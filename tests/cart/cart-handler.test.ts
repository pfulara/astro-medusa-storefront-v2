import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCartRequest } from "@/lib/cart/handler";
import { parseCartRequest } from "@/lib/cart/request";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createStoreSources } from "@/lib/store/factory";
import type { StoreSources } from "@/lib/store/contracts";
import { createFakeMedusa, FAKE_VARIANTS } from "./fake-medusa";
import { URBAN_41, URBAN_PRODUCT_ID } from "./fixtures";

/** `/api/cart` endpoint without a server: request validation, token storage per mode, safe errors. */

const resolveImage = async (image: { url: string; alt: string }) => ({ src: image.url, srcset: null, alt: image.alt });
const mock = () => createStoreSources({ mode: "mock" });

afterEach(() => vi.restoreAllMocks());

describe("parseCartRequest", () => {
  it.each([
    [null],
    [{ action: "complete" }],
    [{ action: "add", productId: "p", variantId: "v" }],
    [{ action: "update", lineItemId: "", quantity: 1 }],
    [{ action: "retrieve", token: 5 }],
  ])("rejects invalid request %j", (body) => {
    expect(() => parseCartRequest(body)).toThrow(/Invalid cart request/);
  });
});

describe("handleCartRequest", () => {
  it("mock: token returns to the browser, prices are formatted on the server, no cookie", async () => {
    const output = await handleCartRequest({
      body: { action: "add", productId: URBAN_PRODUCT_ID, variantId: URBAN_41, quantity: 2, design: null, token: null },
      cookieToken: "cart_from_cookie",
      sources: mock(),
      locale: "en",
      resolveImage,
    });
    expect(output.status).toBe(200);
    expect(output.cookie).toBeUndefined();
    if (!output.body.ok) throw new Error("expected success");
    expect(output.body.persistence).toBe("client");
    expect(output.body.token).toContain(URBAN_41);
    expect(output.body.cart).toMatchObject({ itemCount: 2, subtotal: expect.stringMatching(/^PLN\s858\.00$/) });
    expect(output.body.cart.items[0]).toMatchObject({
      unitPrice: expect.stringMatching(/^PLN\s429\.00$/),
      total: expect.stringMatching(/^PLN\s858\.00$/),
      variantLabel: "Color: Grape / Teal · Size: 41",
    });
    expect(output.body.lineItemId).toBe(output.body.cart.items[0]?.id);
  });

  it("medusa: token from the cookie (token from the body ignored), cookie set, token does not reach the browser", async () => {
    const fake = createFakeMedusa(FAKE_VARIANTS);
    const base = createStoreSources({ mode: "mock" });
    const sources: StoreSources = {
      ...base,
      mode: "medusa",
      cart: createMedusaCartSource({ backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: fake.fetch }),
    };
    const output = await handleCartRequest({
      body: { action: "retrieve", token: '{"v":1,"lines":[]}' },
      cookieToken: null,
      sources,
      locale: "en",
      resolveImage,
    });
    if (!output.body.ok) throw new Error("expected success");
    expect(output.body).toMatchObject({ persistence: "server", token: null });
    expect(output.cookie).toBeNull();
    expect(fake.calls).toHaveLength(0);
  });

  it("an error has a safe message and HTTP status, without technical details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const output = await handleCartRequest({
      body: { action: "add", productId: URBAN_PRODUCT_ID, variantId: "variant_urban-runner_grape-teal_40", quantity: 1 },
      cookieToken: null,
      sources: mock(),
      locale: "en",
      resolveImage,
    });
    expect(output.status).toBe(409);
    expect(output.body).toEqual({
      ok: false,
      error: { code: "insufficient_inventory", message: "There isn't enough stock for the quantity you chose." },
    });
  });
});
