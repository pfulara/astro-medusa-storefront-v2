import type { CheckoutResult, CheckoutSource, CheckoutTokens } from "../../contracts";
import { toPaymentMethodInfo } from "../../checkout/payment-methods";
import { isStoreError, StoreError } from "../../errors";
import { createMoney, toMinorUnits } from "../../money";
import type { CartNotice, Checkout, CheckoutDetails, PaymentMethodInfo, ShippingOption } from "../../types";
import {
  asObject,
  readOptionalArray,
  readOptionalNumber,
  readOptionalObject,
  readOptionalString,
  readString,
  type JsonObject,
} from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import { mapStoreApiOrder, mapStoreApiPlacedOrder, readEnvelope } from "../shared/store-api-customer";
import { mapStoreApiCart, readCartEnvelope } from "../shared/store-api-cart";
import {
  detailsToStoreApi,
  mapStoreApiAddress,
  mapStoreApiRegion,
  mapStoreApiShippingOption,
} from "../shared/store-api-checkout";
import { createMedusaClient, type MedusaClient, type MedusaClientConfig } from "./client";

/**
 * Checkout via the Medusa Store API v2 — cart preparation and (stage 18)
 * order placement. The backend is the source of truth for shipping options, prices and totals.
 *
 * Endpoints used (verified against the Store API v2 documentation, 2026-12):
 * - `GET /store/carts/{id}` — cart with region, address and shipping method,
 * - `POST /store/carts/{id}` — `{ email, shipping_address }`; does not create
 *   an order or payment (documentation: it only deletes previously selected
 *   payment methods, which the storefront does not set anyway),
 * - `GET /store/shipping-options?cart_id=` — options for the cart and address,
 * - `POST /store/shipping-options/{id}/calculate` — pricing of `calculated` options only,
 * - `POST /store/carts/{id}/shipping-methods` — `{ option_id }`,
 * - `GET /store/payment-providers?region_id=` — the region's payment providers.
 *
 * Order placement (stage 18; verified on Medusa v2, 2026-12):
 * - `POST /store/payment-collections` `{ cart_id }` — idempotent: for a cart
 *   with a collection it returns the existing one,
 * - `POST /store/payment-collections/{id}/payment-sessions` `{ provider_id }` —
 *   session of the chosen provider (replaces sessions of other providers),
 * - `POST /store/carts/{id}/complete` — `{ type: "order", order }` or
 *   `{ type: "cart", cart, error }`; retrying for a completed cart returns
 *   the same order,
 * - `GET /store/orders/{id}` — the order for the confirmation page (without login).
 *
 * The storefront does not collect payment data, nor authorize or capture
 * payments (the backend does this on `complete` through the configured provider)
 * and does not redirect to a payment operator.
 *
 * Assumptions to confirm on a running instance (the documentation does not
 * specify them): amounts in major units; the selected option in
 * `shipping_methods[].shipping_option_id`; `shipping_total` including tax.
 */

/** Cart fields needed in checkout (line items with totals, region with countries, address, shipping methods). */
const CHECKOUT_CART_FIELDS =
  "fields=*items,*region,*region.countries,*shipping_address,*shipping_methods,+email,+item_total,+shipping_total,+total";

/** Order fields for the confirmation page (default fields include items, address and totals). */
const ORDER_FIELDS = "fields=%2Bpayment_status,%2Bfulfillment_status";

const EXPIRED_NOTICE: CartNotice = {
  code: "cart_reset",
  message: "Your previous bag has expired. Add items again to check out.",
};

function emptyCheckout(): Checkout {
  return {
    cart: { id: null, currencyCode: null, items: [], itemCount: 0, subtotal: null, total: null },
    region: null,
    details: null,
    shippingOptions: null,
    selectedShippingOptionId: null,
    paymentMethods: [],
    summary: null,
  };
}

function cartPath(cartId: string, suffix = ""): string {
  return `/store/carts/${encodeURIComponent(cartId)}${suffix}`;
}

export function createMedusaCheckoutSource(
  config: MedusaClientConfig,
  client: MedusaClient = createMedusaClient(config),
): CheckoutSource {
  async function fetchCart(cartId: string): Promise<JsonObject | null> {
    try {
      const raw = readCartEnvelope(await client.request("GET", `${cartPath(cartId)}?${CHECKOUT_CART_FIELDS}`), "GET /store/carts");
      return readOptionalString(raw, "completed_at", "cart") === null ? raw : null;
    } catch (error) {
      if (isStoreError(error) && error.code === "not_found") return null;
      throw error;
    }
  }

  /** Price of a `calculated` option; pricing error (e.g. the provider rejected the address) → no price, option unavailable. */
  async function calculateAmount(optionId: string, cartId: string): Promise<number | null> {
    try {
      const raw = asObject(
        await client.request("POST", `/store/shipping-options/${encodeURIComponent(optionId)}/calculate`, { cart_id: cartId }),
        "POST /store/shipping-options/{id}/calculate",
      );
      const option = readOptionalObject(raw, "shipping_option", "calculate");
      return option ? readOptionalNumber(option, "amount", "calculate.shipping_option") : null;
    } catch (error) {
      if (isStoreError(error) && (error.code === "cart_rejected" || error.code === "backend_error" || error.code === "not_found")) {
        console.warn(`[checkout] shipping option "${optionId}" could not be priced (${error.code})`);
        return null;
      }
      throw error;
    }
  }

  async function listShippingOptions(cartId: string, currencyCode: string): Promise<ShippingOption[]> {
    const raw = await client.request("GET", `/store/shipping-options?cart_id=${encodeURIComponent(cartId)}`);
    const list = readListEnvelope(raw, "shipping_options", "GET /store/shipping-options");
    return Promise.all(
      list.map(async (rawOption, index) => {
        const path = `shipping_options[${index}]`;
        const mapped = mapStoreApiShippingOption(rawOption, currencyCode, path);
        // Price only when it makes sense: a `calculated` option available for the cart line items.
        if (mapped.priceType === "flat" || mapped.insufficientInventory) return mapped.option;
        const amount = await calculateAmount(mapped.option.id, cartId);
        return mapStoreApiShippingOption(rawOption, currencyCode, path, amount).option;
      }),
    );
  }

  async function listPaymentMethods(regionId: string): Promise<PaymentMethodInfo[]> {
    const raw = await client.request("GET", `/store/payment-providers?region_id=${encodeURIComponent(regionId)}`);
    return readListEnvelope(raw, "payment_providers", "GET /store/payment-providers").map((rawProvider, index) =>
      toPaymentMethodInfo(readString(asObject(rawProvider, `payment_providers[${index}]`), "id", `payment_providers[${index}]`)),
    );
  }

  async function build(raw: JsonObject, notices: CartNotice[]): Promise<CheckoutResult> {
    const cart = mapStoreApiCart(raw);
    if (cart.items.length === 0 || !cart.id || !cart.subtotal || !cart.total || !cart.currencyCode) {
      return { checkout: { ...emptyCheckout(), cart }, token: null, notices };
    }
    const rawRegion = raw["region"];
    if (rawRegion === undefined || rawRegion === null) throw new StoreError("invalid_data", 'Invalid data at "cart.region": expected object');
    const region = mapStoreApiRegion(rawRegion, "cart.region");

    const email = readOptionalString(raw, "email", "cart");
    const address = mapStoreApiAddress(raw["shipping_address"], "cart.shipping_address");
    const details: CheckoutDetails | null = email && address ? { email, shippingAddress: address } : null;

    const [shippingOptions, paymentMethods] = await Promise.all([
      address ? listShippingOptions(cart.id, cart.currencyCode) : Promise.resolve(null),
      listPaymentMethods(region.id),
    ]);

    const [method] = readOptionalArray(raw, "shipping_methods", "cart");
    const selectedShippingOptionId = method ? readOptionalString(asObject(method, "cart.shipping_methods[0]"), "shipping_option_id", "cart.shipping_methods[0]") : null;
    const shippingTotal = readOptionalNumber(raw, "shipping_total", "cart");
    if (selectedShippingOptionId !== null && shippingTotal === null) {
      throw new StoreError("invalid_data", 'Invalid data at "cart.shipping_total": expected the shipping total');
    }

    const checkout: Checkout = {
      cart,
      region,
      details,
      shippingOptions,
      selectedShippingOptionId,
      paymentMethods,
      summary: {
        subtotal: cart.subtotal,
        shipping:
          selectedShippingOptionId !== null && shippingTotal !== null
            ? createMoney(toMinorUnits(shippingTotal, cart.currencyCode), cart.currencyCode)
            : null,
        // Medusa's `cart.total` already includes shipping — we do not add it again.
        total: cart.total,
      },
    };
    return { checkout, token: null, notices };
  }

  async function requireCart(tokens: CheckoutTokens): Promise<{ id: string; raw: JsonObject }> {
    const raw = tokens.cart ? await fetchCart(tokens.cart) : null;
    if (!raw || readOptionalArray(raw, "items", "cart").length === 0) {
      throw new StoreError("cart_empty", "Checkout requires a non-empty cart");
    }
    return { id: readString(raw, "id", "cart"), raw };
  }

  /** The provider must belong to the cart region — an ID from the browser is not trusted. */
  async function requirePaymentProvider(raw: JsonObject, providerId: string): Promise<string> {
    const region = readOptionalObject(raw, "region", "cart");
    const regionId = region ? readString(region, "id", "cart.region") : null;
    if (!regionId) throw new StoreError("invalid_data", 'Invalid data at "cart.region": expected object');
    const methods = await listPaymentMethods(regionId);
    const method = methods.find((candidate) => candidate.id === providerId);
    if (!method) throw new StoreError("invalid_input", `Payment provider "${providerId}" is not available for the cart region`);
    return method.id;
  }

  return {
    persistence: "server",
    placesOrders: true,

    async load(tokens) {
      if (tokens.cart === null) return { checkout: emptyCheckout(), token: null, notices: [] };
      const raw = await fetchCart(tokens.cart);
      if (!raw) return { checkout: emptyCheckout(), token: null, notices: [EXPIRED_NOTICE] };
      return build(raw, []);
    },

    async updateDetails(tokens, details) {
      const { id } = await requireCart(tokens);
      const raw = await client.request("POST", `${cartPath(id)}?${CHECKOUT_CART_FIELDS}`, detailsToStoreApi(details));
      return build(readCartEnvelope(raw, "POST /store/carts/{id}"), []);
    },

    async selectShippingOption(tokens, optionId) {
      const { id, raw } = await requireCart(tokens);
      const currencyCode = readString(raw, "currency_code", "cart").toLowerCase();
      if (!mapStoreApiAddress(raw["shipping_address"], "cart.shipping_address")) {
        throw new StoreError("checkout_incomplete", "Shipping requires a delivery address");
      }
      const option = (await listShippingOptions(id, currencyCode)).find((candidate) => candidate.id === optionId);
      if (!option?.available) throw new StoreError("shipping_unavailable", `Shipping option "${optionId}" is not available`);
      const updated = await client.request("POST", `${cartPath(id, "/shipping-methods")}?${CHECKOUT_CART_FIELDS}`, { option_id: option.id });
      return build(readCartEnvelope(updated, "POST /store/carts/{id}/shipping-methods"), []);
    },

    async placeOrder(tokens, paymentProviderId) {
      const { id, raw } = await requireCart(tokens);
      const [method] = readOptionalArray(raw, "shipping_methods", "cart");
      if (!readOptionalString(raw, "email", "cart") || !mapStoreApiAddress(raw["shipping_address"], "cart.shipping_address") || !method) {
        throw new StoreError("checkout_incomplete", "Placing an order requires contact details, an address and a delivery option");
      }
      const providerId = await requirePaymentProvider(raw, paymentProviderId);

      const collection = readEnvelope(
        await client.request("POST", "/store/payment-collections", { cart_id: id }),
        "payment_collection",
        "POST /store/payment-collections",
      );
      const collectionId = readString(collection, "id", "payment_collection");
      await client.request("POST", `/store/payment-collections/${encodeURIComponent(collectionId)}/payment-sessions`, {
        provider_id: providerId,
      });

      let completed: JsonObject;
      try {
        completed = asObject(await client.request("POST", cartPath(id, "/complete")), "POST /store/carts/{id}/complete");
      } catch (error) {
        // 4xx on completion (e.g. out of stock, payment rejected) — the cart stays, the customer can fix the data.
        if (isStoreError(error) && error.code === "cart_rejected") {
          throw new StoreError("order_rejected", error.message, { cause: error });
        }
        throw error;
      }
      if (readString(completed, "type", "complete") !== "order") {
        // `{ type: "cart", error }` — the backend message may contain customer data, so only the type goes to the log.
        const failure = readOptionalObject(completed, "error", "complete");
        const type = failure ? readOptionalString(failure, "type", "complete.error") : null;
        throw new StoreError("order_rejected", `Medusa cart completion returned a cart${type ? ` (${type})` : ""}`);
      }
      return mapStoreApiPlacedOrder(completed["order"], "complete.order");
    },

    async getPlacedOrder(orderId) {
      const raw = await client.request("GET", `/store/orders/${encodeURIComponent(orderId)}?${ORDER_FIELDS}`);
      return mapStoreApiOrder(readEnvelope(raw, "order", "GET /store/orders/{id}"));
    },
  };
}
