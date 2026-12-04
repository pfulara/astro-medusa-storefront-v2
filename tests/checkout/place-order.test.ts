import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCheckoutRequest } from "@/lib/checkout/handler";
import { parseCheckoutRequest } from "@/lib/checkout/request";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMedusaCheckoutSource } from "@/lib/store/adapters/medusa/checkout";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import { validateCheckoutDetails } from "@/lib/store/checkout/details";
import type { StoreSources } from "@/lib/store/contracts";
import { createStoreSources } from "@/lib/store/factory";
import { getPlacedOrder, placeOrder } from "@/lib/store/services/checkout";
import { createFakeMedusa, FAKE_SHIPPING_OPTIONS, FAKE_VARIANTS, type FakeMedusaOptions } from "../cart/fake-medusa";
import { URBAN_41 } from "../cart/fixtures";
import { REGION_COUNTRIES, VALID_PL } from "./fixtures";

/** Stage 18: order placement in medusa mode (Store API HTTP mock) and no orders in mock mode. */

const valid = validateCheckoutDetails(VALID_PL, REGION_COUNTRIES);
if (!valid.ok) throw new Error("invalid fixture");
const details = valid.details;
const resolveImage = async (image: { url: string; alt: string }) => ({ src: image.url, srcset: null, alt: image.alt });

afterEach(() => vi.restoreAllMocks());

async function setup(options: FakeMedusaOptions = {}) {
  const fake = createFakeMedusa(FAKE_VARIANTS, FAKE_SHIPPING_OPTIONS, options);
  const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: fake.fetch };
  const cart = createMedusaCartSource(config);
  const added = await cart.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
  const source = createMedusaCheckoutSource(config);
  const sources: StoreSources = { ...createStoreSources({ mode: "mock" }), mode: "medusa", cart, checkout: source };
  const tokens = { cart: added.token, checkout: null };
  return { fake, source, sources, tokens };
}

async function ready(options: FakeMedusaOptions = {}) {
  const context = await setup(options);
  await context.source.updateDetails(context.tokens, details);
  await context.source.selectShippingOption(context.tokens, "so_courier_standard");
  context.fake.calls.length = 0;
  return context;
}

describe("MedusaCheckoutSource.placeOrder", () => {
  it("payment collection → session of the chosen provider → complete; returns the order number", async () => {
    const { fake, source, tokens } = await ready();
    const order = await source.placeOrder(tokens, "pp_system_default");
    expect(order).toEqual({ id: expect.stringMatching(/^order_/), displayId: "#1001" });

    const posts = fake.calls.filter((call) => call.method === "POST").map((call) => call.path.replace(/_\d+/g, "_N"));
    expect(posts).toEqual([
      "/store/payment-collections",
      "/store/payment-collections/pay_col_N/payment-sessions",
      "/store/carts/cart_N/complete",
    ]);
    expect(fake.calls.find((call) => call.path.endsWith("/payment-sessions"))?.body).toEqual({ provider_id: "pp_system_default" });
    // The storefront sends no payment data or amounts.
    expect(fake.calls.find((call) => call.path === "/store/payment-collections")?.body).toEqual({ cart_id: tokens.cart });
  });

  it("order for the confirmation page: line items, address and totals from the backend", async () => {
    const { source, tokens } = await ready();
    const { id } = await source.placeOrder(tokens, "pp_system_default");
    const order = await source.getPlacedOrder(id);
    expect(order).toMatchObject({
      displayId: "#1001",
      email: "ada.nowak@example.com",
      paymentStatus: "authorized",
      total: { amount: 44399, currencyCode: "pln" },
      shippingTotal: { amount: 1499, currencyCode: "pln" },
      shippingMethods: ["Standard courier"],
    });
    expect(order.items).toHaveLength(1);
  });

  it("provider outside the region → invalid_input, without creating a payment", async () => {
    const { fake, source, tokens } = await ready();
    await expect(source.placeOrder(tokens, "pp_evil_redirect")).rejects.toMatchObject({ code: "invalid_input" });
    expect(fake.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("missing shipping or details → checkout_incomplete, without creating a payment", async () => {
    const { fake, source, tokens } = await setup();
    await source.updateDetails(tokens, details);
    fake.calls.length = 0;
    await expect(source.placeOrder(tokens, "pp_system_default")).rejects.toMatchObject({ code: "checkout_incomplete" });
    expect(fake.calls.some((call) => call.path.includes("payment"))).toBe(false);
  });

  it("empty / completed cart → cart_empty (a retry does not place a second order)", async () => {
    const { fake, source, tokens } = await ready();
    await source.placeOrder(tokens, "pp_system_default");
    await expect(source.placeOrder(tokens, "pp_system_default")).rejects.toMatchObject({ code: "cart_empty" });
    expect(fake.orders.size).toBe(1);
    await expect(source.placeOrder({ cart: null, checkout: null }, "pp_system_default")).rejects.toMatchObject({ code: "cart_empty" });
  });

  it("backend returns a cart instead of an order → order_rejected without customer data in the message", async () => {
    const { fake, source, tokens } = await ready({ rejectCompletion: true });
    const error: unknown = await source.placeOrder(tokens, "pp_system_default").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "order_rejected" });
    expect(String(error)).not.toMatch(/ada|nowak/i);
    expect(String(error)).toMatch(/payment_authorization_error/);
    expect(fake.orders.size).toBe(0);
  });

  it("unknown order → not_found", async () => {
    const { source } = await setup();
    await expect(source.getPlacedOrder("order_missing")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("mock mode does not place orders", () => {
  it("placesOrders: false; placeOrder and getPlacedOrder → not_configured", async () => {
    const source = createMockCheckoutSource();
    const token = (await createMockCartSource().addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null })).token;
    expect(source.placesOrders).toBe(false);
    await expect(source.placeOrder({ cart: token, checkout: null }, "pp_system_default")).rejects.toMatchObject({ code: "not_configured" });
    await expect(source.getPlacedOrder("order_1")).rejects.toMatchObject({ code: "not_configured" });
  });

  it("the service rejects an order in mock before reaching the adapter", async () => {
    const sources = createStoreSources({ mode: "mock" });
    const spy = vi.spyOn(sources.checkout, "placeOrder");
    expect(() => placeOrder({ cart: null, checkout: null }, "pp_system_default", sources)).toThrow(/medusa mode/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("services and API", () => {
  it("the service validates identifiers", async () => {
    const { sources } = await setup();
    expect(() => placeOrder({ cart: null, checkout: null }, " ", sources)).toThrow(/payment provider/);
    expect(() => getPlacedOrder("", sources)).toThrow(/order id/);
  });

  it("parseCheckoutRequest: place-order requires paymentProviderId", () => {
    expect(parseCheckoutRequest({ action: "place-order", paymentProviderId: "pp_system_default" })).toMatchObject({ action: "place-order" });
    expect(() => parseCheckoutRequest({ action: "place-order", paymentProviderId: 1 })).toThrow(/paymentProviderId/);
  });

  it("handler: order → confirmation URL and placedOrderId for the endpoint", async () => {
    const { sources, tokens } = await ready();
    const output = await handleCheckoutRequest({
      body: { action: "place-order", paymentProviderId: "pp_system_default" },
      cartCookie: tokens.cart,
      sources,
      locale: "en",
      resolveImage,
    });
    expect(output.status).toBe(200);
    expect(output.body).toEqual({
      ok: true,
      order: { id: output.placedOrderId, displayId: "#1001" },
      redirect: `/order/confirmed/${output.placedOrderId}`,
    });
  });

  it("handler: the checkout view says whether the mode places orders", async () => {
    const { sources, tokens } = await setup();
    const medusa = await handleCheckoutRequest({ body: { action: "load" }, cartCookie: tokens.cart, sources, locale: "en", resolveImage });
    expect(medusa.body).toMatchObject({ ok: true, placesOrders: true });
    const mock = await handleCheckoutRequest({ body: { action: "load" }, cartCookie: null, sources: createStoreSources({ mode: "mock" }), locale: "en", resolveImage });
    expect(mock.body).toMatchObject({ ok: true, placesOrders: false });
  });

  it("handler: mock → 503 not_configured, without placedOrderId", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const output = await handleCheckoutRequest({
      body: { action: "place-order", paymentProviderId: "pp_system_default" },
      cartCookie: null,
      sources: createStoreSources({ mode: "mock" }),
      locale: "en",
      resolveImage,
    });
    expect(output).toMatchObject({ status: 503, body: { ok: false, error: { code: "not_configured" } } });
    expect(output.placedOrderId).toBeUndefined();
  });
});
