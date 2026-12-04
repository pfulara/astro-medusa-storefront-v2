import { afterEach, describe, expect, it, vi } from "vitest";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMedusaCatalogSource } from "@/lib/store/adapters/medusa/catalog";
import type { MedusaClient } from "@/lib/store/adapters/medusa/client";
import { createRegionResolver } from "@/lib/store/adapters/medusa/region";
import { mapStoreApiCategory } from "@/lib/store/adapters/shared/store-api";

afterEach(() => vi.restoreAllMocks());

const config = { backendUrl: "http://medusa.test", publishableKey: "pk_test", cacheTtlMs: 0 };

/** Store API client HTTP mock with two regions: records requests, responds with minimal data. */
function fakeClient() {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const client: MedusaClient = {
    async request(method, path, body) {
      calls.push({ method, path, ...(body ? { body } : {}) });
      const { pathname } = new URL(path, "http://medusa.test");
      if (pathname === "/store/regions") return { regions: [{ id: "reg_eur" }, { id: "reg_usd" }], count: 2 };
      if (pathname === "/store/products") return { products: [], count: 0 };
      if (pathname === "/store/product-categories") return { product_categories: [] };
      if (pathname === "/store/collections") return { collections: [] };
      if (pathname === "/store/carts" && method === "POST") {
        return { cart: { id: "cart_1", currency_code: "eur", items: [], subtotal: 0, total: 0, item_subtotal: 0 } };
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  return { client, calls };
}

describe("shared catalog and cart region (stage 16)", () => {
  it("the catalog computes prices and the cart is created in the same region; the region is fetched once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client, calls } = fakeClient();
    const region = createRegionResolver(client);
    const catalog = createMedusaCatalogSource(config, client, region);
    const cart = createMedusaCartSource(config, client, region);

    await catalog.listProducts();
    await cart.addLineItem(null, { variantId: "variant_1", quantity: 1, design: null }).catch(() => undefined);

    const productCall = calls.find((call) => call.path.startsWith("/store/products"));
    expect(new URL(productCall?.path ?? "", "http://x").searchParams.get("region_id")).toBe("reg_eur");
    const create = calls.find((call) => call.method === "POST" && call.path.startsWith("/store/carts"));
    expect(create?.body).toMatchObject({ region_id: "reg_eur" });
    expect(calls.filter((call) => call.path.startsWith("/store/regions"))).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("2 regions"));
  });

  it("no region → invalid_data; the error is not cached", async () => {
    let regions: { id: string }[] = [];
    const client: MedusaClient = { request: async () => ({ regions, count: regions.length }) };
    const region = createRegionResolver(client);
    await expect(region()).rejects.toMatchObject({ code: "invalid_data" });
    regions = [{ id: "reg_1" }];
    await expect(region()).resolves.toBe("reg_1");
  });
});

describe("category image from metadata", () => {
  it("metadata.image (+ image_alt) → ProductCategory.image; missing or invalid value → null", () => {
    const base = { id: "c1", name: "Retro", handle: "retro" };
    expect(mapStoreApiCategory({ ...base, metadata: { image: "https://cdn.example.com/retro.jpg" } }).image).toEqual({
      id: "c1_image",
      url: "https://cdn.example.com/retro.jpg",
      alt: "Retro",
      rank: 0,
      width: null,
      height: null,
    });
    expect(mapStoreApiCategory({ ...base, metadata: { image: "/images/retro.png", image_alt: "Retro pair" } }).image?.alt).toBe("Retro pair");
    expect(mapStoreApiCategory({ ...base, metadata: {} }).image).toBeNull();
    expect(mapStoreApiCategory(base).image).toBeNull();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(mapStoreApiCategory({ ...base, metadata: { image: "javascript:alert(1)" } }).image).toBeNull();
    expect(mapStoreApiCategory({ ...base, metadata: { image: 42 } }).image).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
