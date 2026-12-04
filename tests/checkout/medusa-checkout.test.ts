import { afterEach, describe, expect, it, vi } from "vitest";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMedusaCheckoutSource } from "@/lib/store/adapters/medusa/checkout";
import { validateCheckoutDetails } from "@/lib/store/checkout/details";
import { createFakeMedusa, FAKE_SHIPPING_OPTIONS, FAKE_VARIANTS, type FakeMedusa } from "../cart/fake-medusa";
import { URBAN_41 } from "../cart/fixtures";
import { REGION_COUNTRIES, VALID_PL } from "./fixtures";

/** Medusa adapter details: endpoints used, `calculated` pricing, errors without a fallback to mocks. */

const valid = validateCheckoutDetails(VALID_PL, REGION_COUNTRIES);
if (!valid.ok) throw new Error("invalid fixture");
const details = valid.details;

afterEach(() => vi.restoreAllMocks());

async function setup(fake: FakeMedusa = createFakeMedusa(FAKE_VARIANTS)) {
  const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: fake.fetch };
  const added = await createMedusaCartSource(config).addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
  fake.calls.length = 0;
  return { fake, source: createMedusaCheckoutSource(config), tokens: { cart: added.token, checkout: null } };
}

const FORBIDDEN_CALL = /payment-collections|payment-sessions|\/complete\b|\/store\/orders/;

describe("MedusaCheckoutSource", () => {
  it("saves the email and address in the cart (POST /store/carts/{id}) in Store API format", async () => {
    const { fake, source, tokens } = await setup();
    await source.updateDetails(tokens, details);
    const update = fake.calls.find((call) => call.method === "POST" && /^\/store\/carts\/[^/?]+\?/.test(call.path));
    expect(update?.body).toEqual({
      email: "ada.nowak@example.com",
      shipping_address: {
        first_name: "Ada",
        last_name: "Nowak",
        address_1: "ul. Prosta 1",
        address_2: "",
        city: "Warszawa",
        postal_code: "00-950",
        country_code: "pl",
        phone: "",
      },
    });
  });

  it("choosing shipping: POST /shipping-methods with option_id; summary from backend totals", async () => {
    const { fake, source, tokens } = await setup();
    await source.updateDetails(tokens, details);
    const result = await source.selectShippingOption(tokens, "so_courier_standard");
    expect(fake.calls.find((call) => call.path.includes("/shipping-methods"))?.body).toEqual({ option_id: "so_courier_standard" });
    expect(result.checkout.summary).toEqual({
      subtotal: { amount: 42900, currencyCode: "pln" },
      shipping: { amount: 1499, currencyCode: "pln" },
      total: { amount: 44399, currencyCode: "pln" },
    });
    expect(result.token).toBeNull();
  });

  it("fetches payment methods read-only (region_id); does not call payments or completion", async () => {
    const { fake, source, tokens } = await setup();
    await source.load(tokens);
    await source.updateDetails(tokens, details);
    await source.selectShippingOption(tokens, "so_parcel_locker");
    expect(fake.calls.some((call) => call.path === "/store/payment-providers?region_id=reg_eu_pl")).toBe(true);
    for (const call of fake.calls) expect(call.path).not.toMatch(FORBIDDEN_CALL);
  });

  it("a `calculated` option is priced via /calculate; a pricing error → option unavailable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const calculated = { id: "so_calculated", name: "Pallet freight", description: "Quoted by carrier.", price_type: "calculated" as const, amount: 19.5, countries: ["pl"] };
    const fake = createFakeMedusa(FAKE_VARIANTS, [...FAKE_SHIPPING_OPTIONS, calculated]);
    const { source, tokens } = await setup(fake);
    const updated = await source.updateDetails(tokens, details);
    expect(updated.checkout.shippingOptions?.find((option) => option.id === "so_calculated")).toMatchObject({
      price: { amount: 1950, currencyCode: "pln" },
      available: true,
    });
    expect(fake.calls.some((call) => call.path === "/store/shipping-options/so_calculated/calculate")).toBe(true);

    const failingFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/calculate")) return new Response(JSON.stringify({ type: "invalid_data" }), { status: 400 });
      return fake.fetch(input, init);
    };
    const failing = createMedusaCheckoutSource({ backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: failingFetch });
    const reloaded = await failing.load(tokens);
    expect(reloaded.checkout.shippingOptions?.find((option) => option.id === "so_calculated")).toMatchObject({ price: null, available: false });
  });

  it("rejected address (e.g. a country outside the region on the backend) → cart_rejected", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { source, tokens } = await setup();
    await expect(source.updateDetails(tokens, { ...details, shippingAddress: { ...details.shippingAddress, countryCode: "fr" } })).rejects.toMatchObject({
      code: "cart_rejected",
    });
  });

  it("backend unavailable → backend_unavailable (without switching to mocks)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const offline = createMedusaCheckoutSource({
      backendUrl: "http://medusa.test",
      publishableKey: "pk_test",
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    await expect(offline.load({ cart: "cart_1", checkout: null })).rejects.toMatchObject({ code: "backend_unavailable" });
  });

  it("expired cart → empty checkout with a message; the checkout token from the browser is ignored", async () => {
    const { source } = await setup();
    const result = await source.load({ cart: "cart_missing", checkout: '{"v":1}' });
    expect(result).toMatchObject({ token: null, notices: [{ code: "cart_reset" }], checkout: { summary: null } });
  });

  it("the address from the cart fills in the details (page refresh)", async () => {
    const { source, tokens } = await setup();
    await source.updateDetails(tokens, details);
    expect((await source.load(tokens)).checkout.details).toEqual(details);
  });
});
