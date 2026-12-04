import { afterEach, describe, expect, it, vi } from "vitest";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createFakeMedusa, FAKE_VARIANTS } from "./fake-medusa";
import { customUrbanDesign, URBAN_41 } from "./fixtures";

/** Medusa adapter details: headers, design metadata, expired cart, error mapping. */

const config = { backendUrl: "http://medusa.test/", publishableKey: "pk_test" };

afterEach(() => vi.restoreAllMocks());

describe("MedusaCartSource", () => {
  it("sends the publishable key, expands line items and stores the design in line item metadata", async () => {
    const fake = createFakeMedusa(FAKE_VARIANTS);
    const source = createMedusaCartSource({ ...config, fetch: fake.fetch });
    const design = await customUrbanDesign();
    const result = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design });

    // Cart region is the same as in the catalog (the first from /store/regions).
    expect(fake.calls[0]).toMatchObject({ method: "GET", path: "/store/regions?fields=id&limit=50" });
    const create = fake.calls[1];
    expect(create).toMatchObject({ method: "POST", path: "/store/carts?fields=*items" });
    expect(create?.headers["x-publishable-api-key"]).toBe("pk_test");
    expect(create?.body).toMatchObject({
      region_id: "reg_eu_pl",
      items: [{ variant_id: URBAN_41, quantity: 1, metadata: { design_id: design.designId, design: { designId: design.designId } } }],
    });
    // token = cart_id.
    expect(result.token).toBe(result.cart.id);
    expect(result.cart.items[0]?.design?.designId).toBe(design.designId);
  });

  it("expired / nonexistent cart → empty cart with a message and a new cart on add", async () => {
    const fake = createFakeMedusa(FAKE_VARIANTS);
    const source = createMedusaCartSource({ ...config, fetch: fake.fetch });
    const retrieved = await source.retrieve("cart_missing");
    expect(retrieved).toMatchObject({ token: null, notices: [{ code: "cart_reset" }], cart: { items: [] } });
    const added = await source.addLineItem("cart_missing", { variantId: URBAN_41, quantity: 1, design: null });
    expect(added.token).not.toBe("cart_missing");
  });

  it("rejection by the backend (e.g. stock) → cart_rejected", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = createFakeMedusa({ ...FAKE_VARIANTS, [URBAN_41]: { ...FAKE_VARIANTS[URBAN_41]!, stock: 0 } });
    const source = createMedusaCartSource({ ...config, fetch: fake.fetch });
    await expect(source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null })).rejects.toMatchObject({
      code: "cart_rejected",
    });
  });

  it("network / timeout → backend_unavailable; 5xx → backend_error; 401 → backend_error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const offline = createMedusaCartSource({ ...config, fetch: () => Promise.reject(new TypeError("fetch failed")) });
    await expect(offline.retrieve("cart_1")).rejects.toMatchObject({ code: "backend_unavailable" });

    const failing = createMedusaCartSource({ ...config, fetch: async () => new Response("oops", { status: 500 }) });
    await expect(failing.retrieve("cart_1")).rejects.toMatchObject({ code: "backend_error" });

    const unauthorized = createMedusaCartSource({ ...config, publishableKey: "pk_wrong", fetch: createFakeMedusa(FAKE_VARIANTS).fetch });
    await expect(unauthorized.retrieve("cart_1")).rejects.toMatchObject({ code: "backend_error" });
  });

  it("response without backend totals → invalid_data (the adapter does not compute totals itself)", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          cart: {
            id: "cart_1",
            currency_code: "pln",
            items: [{ id: "i1", title: "X", product_id: "p", variant_id: "v", quantity: 1, unit_price: 10, total: 10 }],
          },
        }),
        { status: 200 },
      );
    await expect(createMedusaCartSource({ ...config, fetch: fetchImpl }).retrieve("cart_1")).rejects.toMatchObject({
      code: "invalid_data",
    });
  });

  it("a completed cart is not used", async () => {
    const fake = createFakeMedusa(FAKE_VARIANTS);
    const source = createMedusaCartSource({ ...config, fetch: fake.fetch });
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const stored = fake.carts.get(added.token ?? "");
    if (stored) stored.completed_at = "2026-12-01T00:00:00.000Z";
    expect((await source.retrieve(added.token)).token).toBeNull();
  });
});
