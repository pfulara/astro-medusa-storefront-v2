import { afterEach, describe, expect, it, vi } from "vitest";
import type { CartSource, CheckoutSource, CheckoutTokens } from "@/lib/store/contracts";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMedusaCheckoutSource } from "@/lib/store/adapters/medusa/checkout";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import regionsJson from "@/data/mock/regions.json";
import shippingOptionsJson from "@/data/mock/shipping-options.json";
import { validateCheckoutDetails } from "@/lib/store/checkout/details";
import type { CheckoutDetails } from "@/lib/store/types";
import { createFakeMedusa, FAKE_VARIANTS } from "../cart/fake-medusa";
import { CARE_KIT, URBAN_41 } from "../cart/fixtures";
import { PL_AVAILABLE_OPTIONS, REGION_COUNTRIES, VALID_PL } from "./fixtures";

/**
 * Shared checkout contract — the same scenario for the mock adapter and the Medusa adapter
 * (Store API HTTP mock). Tokens are passed the same way the endpoint does it.
 */

interface Pair {
  cart: CartSource;
  checkout: CheckoutSource;
}

const adapters: Array<[string, () => Pair]> = [
  [
    "mock",
    () => {
      const cart = createMockCartSource();
      return { cart, checkout: createMockCheckoutSource({ regions: regionsJson, shippingOptions: shippingOptionsJson, cart }) };
    },
  ],
  [
    "medusa",
    () => {
      const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: createFakeMedusa(FAKE_VARIANTS).fetch };
      return { cart: createMedusaCartSource(config), checkout: createMedusaCheckoutSource(config) };
    },
  ],
];

function details(overrides: Partial<typeof VALID_PL> = {}): CheckoutDetails {
  const result = validateCheckoutDetails({ ...VALID_PL, ...overrides }, REGION_COUNTRIES);
  if (!result.ok) throw new Error("invalid fixture");
  return result.details;
}

afterEach(() => vi.restoreAllMocks());

describe.each(adapters)("CheckoutSource — %s", (_name, create) => {
  async function withItems(): Promise<{ pair: Pair; tokens: CheckoutTokens }> {
    const pair = create();
    const first = await pair.cart.addLineItem(null, { variantId: URBAN_41, quantity: 2, design: null });
    const second = await pair.cart.addLineItem(first.token, { variantId: CARE_KIT, quantity: 1, design: null });
    return { pair, tokens: { cart: second.token, checkout: null } };
  }

  it("empty cart: no region, options or summary; operations report cart_empty", async () => {
    const { checkout } = create();
    const result = await checkout.load({ cart: null, checkout: null });
    expect(result.checkout).toMatchObject({ region: null, summary: null, shippingOptions: null, details: null });
    expect(result.checkout.cart.items).toHaveLength(0);
    await expect(checkout.updateDetails({ cart: null, checkout: null }, details())).rejects.toMatchObject({ code: "cart_empty" });
    await expect(checkout.selectShippingOption({ cart: null, checkout: null }, "so_courier_standard")).rejects.toMatchObject({
      code: "cart_empty",
    });
  });

  it("before the address is given: region with countries, payment methods; shipping options require an address", async () => {
    const { pair, tokens } = await withItems();
    const { checkout } = await pair.checkout.load(tokens);
    expect(checkout.region?.currencyCode).toBe("pln");
    expect(checkout.region?.countries.map((country) => country.code)).toEqual(REGION_COUNTRIES);
    expect(checkout.shippingOptions).toBeNull();
    expect(checkout.paymentMethods.map((method) => method.label)).toEqual(["Card", "BLIK", "Przelewy24", "Manual payment"]);
    expect(checkout.summary).toEqual({
      subtotal: { amount: 2 * 42900 + 8900, currencyCode: "pln" },
      shipping: null,
      total: { amount: 2 * 42900 + 8900, currencyCode: "pln" },
    });
    await expect(pair.checkout.selectShippingOption(tokens, "so_courier_standard")).rejects.toMatchObject({ code: "checkout_incomplete" });
  });

  it("address → options for the country (including an unavailable one), choosing shipping updates the summary", async () => {
    const { pair, tokens } = await withItems();
    const updated = await pair.checkout.updateDetails(tokens, details());
    expect(updated.checkout.details).toEqual(details());
    const options = updated.checkout.shippingOptions ?? [];
    expect(options.filter((option) => option.available).map((option) => option.id)).toEqual(PL_AVAILABLE_OPTIONS);
    expect(options.find((option) => option.id === "so_same_day_warsaw")).toMatchObject({ available: false });
    expect(options.find((option) => option.id === "so_courier_standard")).toEqual({
      id: "so_courier_standard",
      name: "Standard courier",
      description: "Door-to-door delivery in 2–4 business days.",
      price: { amount: 1499, currencyCode: "pln" },
      available: true,
    });

    const next = { ...tokens, checkout: updated.token };
    const selected = await pair.checkout.selectShippingOption(next, "so_courier_express");
    expect(selected.checkout.selectedShippingOptionId).toBe("so_courier_express");
    expect(selected.checkout.summary).toEqual({
      subtotal: { amount: 94700, currencyCode: "pln" },
      shipping: { amount: 2999, currencyCode: "pln" },
      total: { amount: 94700 + 2999, currencyCode: "pln" },
    });

    // State is preserved on re-read (page refresh).
    const reloaded = await pair.checkout.load({ ...tokens, checkout: selected.token });
    expect(reloaded.checkout).toMatchObject({ selectedShippingOptionId: "so_courier_express", details: details() });
    expect(reloaded.checkout.summary?.total).toEqual({ amount: 97699, currencyCode: "pln" });
  });

  it("unavailable or unknown option → shipping_unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { pair, tokens } = await withItems();
    const updated = await pair.checkout.updateDetails(tokens, details());
    const next = { ...tokens, checkout: updated.token };
    await expect(pair.checkout.selectShippingOption(next, "so_same_day_warsaw")).rejects.toMatchObject({ code: "shipping_unavailable" });
    await expect(pair.checkout.selectShippingOption(next, "so_missing")).rejects.toMatchObject({ code: "shipping_unavailable" });
  });

  it("changing the country to one the selected option does not reach clears the selection and shipping cost", async () => {
    const { pair, tokens } = await withItems();
    const updated = await pair.checkout.updateDetails(tokens, details());
    const selected = await pair.checkout.selectShippingOption({ ...tokens, checkout: updated.token }, "so_parcel_locker");
    const moved = await pair.checkout.updateDetails(
      { ...tokens, checkout: selected.token },
      details({ countryCode: "cz", postalCode: "110 00", city: "Praha" }),
    );
    expect(moved.checkout.selectedShippingOptionId).toBeNull();
    expect(moved.checkout.summary?.shipping).toBeNull();
    expect(moved.checkout.shippingOptions?.map((option) => option.id)).toEqual(["so_courier_standard"]);
  });
});
