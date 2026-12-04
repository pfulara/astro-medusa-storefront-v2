import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import regionsJson from "@/data/mock/regions.json";
import shippingOptionsJson from "@/data/mock/shipping-options.json";
import {
  MOCK_CHECKOUT_STATE_VERSION,
  readMockCheckoutState,
  serializeMockCheckoutState,
} from "@/lib/store/checkout/mock-state";
import { validateCheckoutDetails } from "@/lib/store/checkout/details";
import { URBAN_41 } from "../cart/fixtures";
import { REGION_COUNTRIES, VALID_PL } from "./fixtures";

/** Mock mode details: state in the browser (sessionStorage), versioning, determinism. */

const valid = validateCheckoutDetails(VALID_PL, REGION_COUNTRIES);
if (!valid.ok) throw new Error("invalid fixture");
const details = valid.details;

afterEach(() => vi.restoreAllMocks());

async function cartToken(): Promise<string | null> {
  return (await createMockCartSource().addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null })).token;
}

describe("mock checkout state", () => {
  it("write and read are symmetric; empty state → null", () => {
    const token = serializeMockCheckoutState({ details, shippingOptionId: "so_courier_standard" });
    expect(token).not.toBeNull();
    expect(readMockCheckoutState(token, REGION_COUNTRIES)).toEqual({
      state: { details, shippingOptionId: "so_courier_standard" },
      notices: [],
    });
    expect(serializeMockCheckoutState({ details: null, shippingOptionId: null })).toBeNull();
  });

  it.each([
    ["corrupted JSON", "{"],
    ["different version", JSON.stringify({ v: MOCK_CHECKOUT_STATE_VERSION + 1, details: null, shippingOptionId: null })],
    ["details fail validation", JSON.stringify({ v: MOCK_CHECKOUT_STATE_VERSION, details: { email: "x" }, shippingOptionId: null })],
    ["state too large", "x".repeat(5000)],
  ])("%s → empty state with a message, without data in the log", (_label, token) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = readMockCheckoutState(token, REGION_COUNTRIES);
    expect(result.state).toEqual({ details: null, shippingOptionId: null });
    expect(result.notices).toMatchObject([{ code: "cart_reset" }]);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("Nowak");
  });
});

describe("MockCheckoutSource", () => {
  it("checkout token only with form details and the shipping choice — no prices or totals", async () => {
    const source = createMockCheckoutSource();
    const tokens = { cart: await cartToken(), checkout: null };
    const updated = await source.updateDetails(tokens, details);
    const selected = await source.selectShippingOption({ ...tokens, checkout: updated.token }, "so_parcel_locker");
    const stored: unknown = JSON.parse(selected.token ?? "null");
    expect(stored).toEqual({
      v: MOCK_CHECKOUT_STATE_VERSION,
      details: expect.objectContaining({ email: "ada.nowak@example.com", countryCode: "pl" }),
      shippingOptionId: "so_parcel_locker",
    });
    expect(selected.token).not.toMatch(/amount|total|999/);
  });

  it("an emptied cart clears the checkout state (token null)", async () => {
    const source = createMockCheckoutSource();
    const updated = await source.updateDetails({ cart: await cartToken(), checkout: null }, details);
    const result = await source.load({ cart: null, checkout: updated.token });
    expect(result.token).toBeNull();
    expect(result.checkout.details).toBeNull();
  });

  it("a shipping choice unavailable after the details change → shipping_reset message", async () => {
    const source = createMockCheckoutSource();
    const cart = await cartToken();
    const token = serializeMockCheckoutState({ details, shippingOptionId: "so_same_day_warsaw" });
    const result = await source.load({ cart, checkout: token });
    expect(result.checkout.selectedShippingOptionId).toBeNull();
    expect(result.notices).toMatchObject([{ code: "shipping_reset" }]);
  });

  it("mismatched shipping option currency in the data → invalid_data", async () => {
    const broken = {
      shipping_options: [{ ...shippingOptionsJson.shipping_options[0], currency_code: "eur" }],
    };
    const source = createMockCheckoutSource({ regions: regionsJson, shippingOptions: broken });
    await expect(source.load({ cart: await cartToken(), checkout: null })).rejects.toMatchObject({ code: "invalid_data" });
  });

  it("the result is deterministic", async () => {
    const tokens = { cart: await cartToken(), checkout: null };
    const a = await createMockCheckoutSource().updateDetails(tokens, details);
    const b = await createMockCheckoutSource().updateDetails(tokens, details);
    expect(a).toEqual(b);
  });
});
