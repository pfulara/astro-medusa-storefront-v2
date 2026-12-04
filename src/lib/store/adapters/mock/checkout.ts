import regionsJson from "@/data/mock/regions.json";
import shippingOptionsJson from "@/data/mock/shipping-options.json";
import type { CartSource, CheckoutResult, CheckoutSource, CheckoutTokens } from "../../contracts";
import {
  readMockCheckoutState,
  serializeMockCheckoutState,
  type MockCheckoutState,
} from "../../checkout/mock-state";
import { toPaymentMethodInfo } from "../../checkout/payment-methods";
import { StoreError } from "../../errors";
import { createMoney } from "../../money";
import type { Cart, CartNotice, Checkout, PaymentMethodInfo, Region, ShippingOption } from "../../types";
import { asObject, readOptionalString } from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import {
  mapStoreApiRegion,
  mapStoreApiShippingOption,
  readRegionPaymentProviderIds,
  readServiceZoneCountries,
} from "../shared/store-api-checkout";
import { createMockCartSource } from "./cart";

/**
 * Checkout in mock mode — a simulation of preparing the cart for purchase.
 *
 * Stateless like the mock cart: line items come from the cart (`CartSource`),
 * customer data and the shipping choice — from the browser state (`checkout/mock-state.ts`).
 * Shipping options are filtered by the address country (service zones from the JSON),
 * and the total (line items + shipping) is computed by the adapter. No order or payment is created.
 */

export interface MockCheckoutInput {
  regions: unknown;
  shippingOptions: unknown;
  cart?: CartSource;
}

interface MockShippingEntry {
  option: ShippingOption;
  countries: string[];
}

interface MockCheckoutData {
  region: Region;
  paymentMethods: PaymentMethodInfo[];
  shipping: MockShippingEntry[];
}

function parse(input: MockCheckoutInput): MockCheckoutData {
  // The demo has one region — like a Medusa store with a single default region.
  const [rawRegion] = readListEnvelope(input.regions, "regions", "regions.json");
  if (!rawRegion) throw new StoreError("invalid_data", "regions.json must contain a region");
  const region = mapStoreApiRegion(rawRegion, "regions[0]");
  const shipping = readListEnvelope(input.shippingOptions, "shipping_options", "shipping-options.json").map((raw, index) => {
    const path = `shipping_options[${index}]`;
    const currency = readOptionalString(asObject(raw, path), "currency_code", path)?.toLowerCase() ?? region.currencyCode;
    if (currency !== region.currencyCode) {
      throw new StoreError("invalid_data", `${path} uses ${currency}, region uses ${region.currencyCode}`);
    }
    return { option: mapStoreApiShippingOption(raw, region.currencyCode, path).option, countries: readServiceZoneCountries(raw, path) };
  });
  return {
    region,
    paymentMethods: readRegionPaymentProviderIds(rawRegion, "regions[0]").map(toPaymentMethodInfo),
    shipping,
  };
}

export function createMockCheckoutSource(
  input: MockCheckoutInput = { regions: regionsJson, shippingOptions: shippingOptionsJson },
): CheckoutSource {
  const cartSource = input.cart ?? createMockCartSource();
  let cache: MockCheckoutData | null = null;
  const data = () => (cache ??= parse(input));

  function optionsFor(countryCode: string): ShippingOption[] {
    return data()
      .shipping.filter((entry) => entry.countries.includes(countryCode))
      .map((entry) => ({ ...entry.option, price: entry.option.price ? { ...entry.option.price } : null }));
  }

  function build(cart: Cart, state: MockCheckoutState, notices: CartNotice[]): CheckoutResult {
    const { region, paymentMethods } = data();
    if (cart.items.length === 0 || !cart.subtotal || !cart.total) {
      // Empty cart: nothing to prepare — the checkout state is no longer needed.
      const checkout: Checkout = {
        cart,
        region: null,
        details: null,
        shippingOptions: null,
        selectedShippingOptionId: null,
        paymentMethods: [],
        summary: null,
      };
      return { checkout, token: null, notices };
    }
    if (cart.currencyCode !== region.currencyCode) {
      throw new StoreError("invalid_data", `Cart currency ${String(cart.currencyCode)} does not match region ${region.currencyCode}`);
    }

    const shippingOptions = state.details ? optionsFor(state.details.shippingAddress.countryCode) : null;
    const selected = shippingOptions?.find((option) => option.id === state.shippingOptionId && option.available) ?? null;
    let nextState = state;
    if (state.shippingOptionId !== null && selected === null) {
      // E.g. changing the country to one the option does not reach.
      notices.push({ code: "shipping_reset", message: "Your delivery option isn't available for this address. Please choose another one." });
      nextState = { ...state, shippingOptionId: null };
    }

    const shipping = selected?.price ?? null;
    const checkout: Checkout = {
      cart,
      region: { ...region, countries: region.countries.map((country) => ({ ...country })) },
      details: nextState.details,
      shippingOptions,
      selectedShippingOptionId: selected?.id ?? null,
      paymentMethods: paymentMethods.map((method) => ({ ...method })),
      summary: {
        subtotal: { ...cart.subtotal },
        shipping: shipping ? { ...shipping } : null,
        total: createMoney(cart.total.amount + (shipping?.amount ?? 0), cart.total.currencyCode),
      },
    };
    return { checkout, token: serializeMockCheckoutState(nextState), notices };
  }

  async function load(tokens: CheckoutTokens): Promise<{ cart: Cart; state: MockCheckoutState; notices: CartNotice[] }> {
    const cartResult = await cartSource.retrieve(tokens.cart);
    const countries = data().region.countries.map((country) => country.code);
    const read = readMockCheckoutState(tokens.checkout, countries);
    return { cart: cartResult.cart, state: read.state, notices: [...cartResult.notices, ...read.notices] };
  }

  function assertNotEmpty(cart: Cart): void {
    if (cart.items.length === 0) throw new StoreError("cart_empty", "Checkout requires a non-empty cart");
  }

  return {
    persistence: "client",
    // Mock mode is a demo: orders are placed only by Medusa (stage 18).
    placesOrders: false,

    async load(tokens) {
      const { cart, state, notices } = await load(tokens);
      return build(cart, state, notices);
    },

    async updateDetails(tokens, details) {
      const { cart, state, notices } = await load(tokens);
      assertNotEmpty(cart);
      return build(cart, { ...state, details }, notices);
    },

    async selectShippingOption(tokens, optionId) {
      const { cart, state, notices } = await load(tokens);
      assertNotEmpty(cart);
      if (!state.details) throw new StoreError("checkout_incomplete", "Shipping requires a delivery address");
      const option = optionsFor(state.details.shippingAddress.countryCode).find((candidate) => candidate.id === optionId);
      if (!option?.available) throw new StoreError("shipping_unavailable", `Shipping option "${optionId}" is not available`);
      return build(cart, { ...state, shippingOptionId: option.id }, notices);
    },

    async placeOrder() {
      throw new StoreError("not_configured", "Orders can only be placed in medusa mode");
    },

    async getPlacedOrder() {
      throw new StoreError("not_configured", "Orders exist only in medusa mode");
    },
  };
}
