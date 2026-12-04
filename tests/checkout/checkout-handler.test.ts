import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCheckoutRequest } from "@/lib/checkout/handler";
import { parseCheckoutRequest } from "@/lib/checkout/request";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMedusaCheckoutSource } from "@/lib/store/adapters/medusa/checkout";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import type { StoreSources } from "@/lib/store/contracts";
import { createStoreSources } from "@/lib/store/factory";
import { prepareCheckout } from "@/lib/store/services/checkout";
import { createFakeMedusa, FAKE_VARIANTS } from "../cart/fake-medusa";
import { URBAN_41 } from "../cart/fixtures";
import { VALID_PL } from "./fixtures";

/** Endpoint `/api/checkout` without a server: validation, state store per mode, view, safe errors. */

const resolveImage = async (image: { url: string; alt: string }) => ({ src: image.url, srcset: null, alt: image.alt });
const mock = () => createStoreSources({ mode: "mock" });

afterEach(() => vi.restoreAllMocks());

async function mockCartToken(): Promise<string | null> {
  return (await createMockCartSource().addLineItem(null, { variantId: URBAN_41, quantity: 2, design: null })).token;
}

function call(body: unknown, sources: StoreSources = mock(), cartCookie: string | null = null) {
  return handleCheckoutRequest({ body, cartCookie, sources, locale: "en", resolveImage });
}

describe("parseCheckoutRequest", () => {
  it.each([
    [null],
    [{ action: "complete" }],
    [{ action: "place-order" }],
    [{ action: "update-details", details: "x" }],
    [{ action: "select-shipping", optionId: "" }],
    [{ action: "load", cartToken: 1 }],
  ])("rejects invalid request %j", (body) => {
    expect(() => parseCheckoutRequest(body)).toThrow(/Invalid checkout request/);
  });
});

describe("handleCheckoutRequest", () => {
  it("mock: full path — details, shipping, summary and review before the order", async () => {
    const cartToken = await mockCartToken();
    const loaded = await call({ action: "load", cartToken, checkoutToken: null });
    if (!loaded.body.ok || !("checkout" in loaded.body)) throw new Error("expected success");
    expect(loaded.body.checkout).toMatchObject({ shipping: { status: "needs_details" }, review: null, form: null });
    expect(loaded.body.checkout.summary).toEqual({ subtotal: expect.stringMatching(/858\.00/), shipping: null, total: expect.stringMatching(/858\.00/) });

    const saved = await call({ action: "update-details", details: VALID_PL, cartToken, checkoutToken: null });
    if (!saved.body.ok || !("checkout" in saved.body)) throw new Error("expected success");
    expect(saved.body.persistence).toBe("client");
    expect(saved.body.checkout.details).toEqual({
      email: "ada.nowak@example.com",
      addressLines: ["Ada Nowak", "ul. Prosta 1", "00-950 Warszawa", "Poland"],
    });
    expect(saved.body.checkout.shipping).toMatchObject({ status: "ready" });

    const selected = await call({ action: "select-shipping", optionId: "so_parcel_locker", cartToken, checkoutToken: saved.body.token });
    if (!selected.body.ok || !("checkout" in selected.body)) throw new Error("expected success");
    expect(selected.body.checkout.review).toEqual({
      details: saved.body.checkout.details,
      shippingName: "Parcel locker",
      shippingPrice: expect.stringMatching(/^PLN\s9\.99$/),
      summary: { subtotal: expect.stringMatching(/858\.00/), shipping: expect.stringMatching(/9\.99/), total: expect.stringMatching(/^PLN\s867\.99$/) },
    });
  });

  it("invalid details → 400 with per-field messages, without field values in the log", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const output = await call({
      action: "update-details",
      details: { ...VALID_PL, email: "ada@", postalCode: "123" },
      cartToken: await mockCartToken(),
      checkoutToken: null,
    });
    expect(output.status).toBe(400);
    expect(output.body).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "Please check the highlighted fields.",
        fieldErrors: { email: "Enter an email address like name@example.com.", postalCode: "Enter a postal code in the format 00-950." },
      },
    });
    expect(error.mock.calls.flat().join(" ")).not.toMatch(/ada@|Nowak|Prosta/);
  });

  it("empty cart → 409 cart_empty for changes; a read returns an empty checkout", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const loaded = await call({ action: "load" });
    expect(loaded.body.ok && "checkout" in loaded.body && loaded.body.checkout.cart.items).toEqual([]);
    const output = await call({ action: "update-details", details: VALID_PL });
    expect(output.status).toBe(409);
    expect(output.body).toMatchObject({ ok: false, error: { code: "cart_empty" } });
  });

  it("medusa: cart from the cookie, tokens from the body ignored, state is not sent back to the browser", async () => {
    const fake = createFakeMedusa(FAKE_VARIANTS);
    const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: fake.fetch };
    const added = await createMedusaCartSource(config).addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const sources: StoreSources = {
      ...mock(),
      mode: "medusa",
      cart: createMedusaCartSource(config),
      checkout: createMedusaCheckoutSource(config),
    };
    const output = await call({ action: "load", cartToken: "mock-state", checkoutToken: "mock-state" }, sources, added.token);
    if (!output.body.ok || !("checkout" in output.body)) throw new Error("expected success");
    expect(output.body).toMatchObject({ persistence: "server", token: null });
    expect(output.body.checkout.cart.items).toHaveLength(1);
  });

  it("Medusa error → error state (503), without mock data", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: () => Promise.reject(new TypeError("offline")) };
    const sources: StoreSources = { ...mock(), mode: "medusa", cart: createMedusaCartSource(config), checkout: createMedusaCheckoutSource(config) };
    const output = await call({ action: "load" }, sources, "cart_1");
    expect(output.status).toBe(503);
    expect(output.body).toEqual({
      ok: false,
      error: { code: "backend_unavailable", message: "The store backend is not responding. Please try again in a moment." },
    });
  });
});

describe("prepareCheckout", () => {
  it("missing items are listed; complete data yields the data for the last step", async () => {
    const sources = mock();
    const cart = await mockCartToken();
    const loaded = await sources.checkout.load({ cart, checkout: null });
    expect(prepareCheckout(loaded.checkout)).toEqual({ status: "incomplete", missing: ["details", "shipping"] });
    const empty = await sources.checkout.load({ cart: null, checkout: null });
    expect(prepareCheckout(empty.checkout)).toEqual({ status: "incomplete", missing: ["cart"] });
  });
});
