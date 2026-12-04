import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { createMockMerchandisingSource } from "@/lib/store/adapters/mock/merchandising";
import { createMockReviewsSource } from "@/lib/store/adapters/mock/reviews";
import { createMockCustomerSource } from "@/lib/store/adapters/mock/customer";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import type { StoreSources } from "@/lib/store/contracts";
import { StoreError } from "@/lib/store/errors";
import { createStoreSources } from "@/lib/store/factory";
import { loadProductPage, RELATED_PRODUCTS_LIMIT, type ProductPageData } from "@/lib/product/product-page";

function mockSources(): StoreSources {
  return {
    mode: "mock",
    catalog: createMockCatalogSource(),
    cart: createMockCartSource(),
    checkout: createMockCheckoutSource(),
    merchandising: createMockMerchandisingSource(),
    reviews: createMockReviewsSource(),
    customer: createMockCustomerSource(),
  };
}

const load = (handle: string, search = "", sources = mockSources()) =>
  loadProductPage({ handle, url: new URL(`/products/${handle}${search}`, "http://localhost"), sources });

function expectOk(data: ProductPageData): Extract<ProductPageData, { status: "ok" }> {
  if (data.status !== "ok") throw new Error(`Expected ok, got ${data.status}`);
  return data;
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errorLog.mockRestore());

describe("loadProductPage (mock mode)", () => {
  it("loads a product with variants by handle, without a preselected choice", async () => {
    const data = expectOk(await load("urban-runner"));
    expect(data.product.id).toBe("prod_urban_runner");
    expect(data.product.variants).toHaveLength(12);
    expect(data.selection).toEqual({});
  });

  it("assets served from the project: GLB model and color images with dimensions", async () => {
    const { product } = expectOk(await load("urban-runner"));
    expect(product.model3dUrl).toBe("/models/sneakers/urban-runner.glb");
    expect(product.images.map((image) => image.url)).toEqual([
      "/images/products/urban-runner/grape-teal.png",
      "/images/products/urban-runner/petal-pink.png",
    ]);
    expect(product.images[0]).toMatchObject({ alt: "Urban Runner in Grape / Teal", width: 1024, height: 1024 });
    expect(product.thumbnail?.url).toBe("/images/products/urban-runner/grape-teal.png");
  });

  it("restores the selection from ?variant=", async () => {
    const data = expectOk(await load("urban-runner", "?variant=variant_urban-runner_grape-teal_41"));
    expect(data.selection).toEqual({ "opt_color_urban-runner": "Grape / Teal", "opt_size_urban-runner": "41" });
  });

  it("keeps the selection of a sold-out variant from the link", async () => {
    const data = expectOk(await load("urban-runner", "?variant=variant_urban-runner_grape-teal_40"));
    expect(data.selection).toEqual({ "opt_color_urban-runner": "Grape / Teal", "opt_size_urban-runner": "40" });
  });

  it("unknown variant → redirect to the URL without a selection", async () => {
    expect(await load("urban-runner", "?variant=variant_cloud-pace_black_41")).toEqual({
      status: "redirect",
      location: "/products/urban-runner",
    });
  });

  it("complete selection from a no-JS form → canonical ?variant=", async () => {
    const search = "?option.opt_color_urban-runner=Petal+Pink&option.opt_size_urban-runner=42";
    expect(await load("urban-runner", search)).toEqual({
      status: "redirect",
      location: "/products/urban-runner?variant=variant_urban-runner_petal-pink_42",
    });
  });

  it("a partial selection from the form renders the page with that selection", async () => {
    const data = expectOk(await load("urban-runner", "?option.opt_color_urban-runner=Petal%20Pink&option.foo=bar"));
    expect(data.selection).toEqual({ "opt_color_urban-runner": "Petal Pink" });
  });

  it("product without selectable variants and with a single image", async () => {
    const data = expectOk(await load("care-kit"));
    expect(data.product.options).toEqual([]);
    expect(data.product.variants).toHaveLength(1);
    expect(data.product.images).toHaveLength(1);
    expect(data.product.model3dUrl).toBeNull();
    // The only product in the category — no recommendations is a valid, empty result.
    expect(data.related).toEqual({ status: "ok", data: [] });
  });

  it("recommendations: same category, excluding the current product", async () => {
    const data = expectOk(await load("urban-runner"));
    if (data.related.status !== "ok") throw new Error("related failed");
    expect(data.related.data.length).toBeGreaterThan(0);
    expect(data.related.data.length).toBeLessThanOrEqual(RELATED_PRODUCTS_LIMIT);
    for (const product of data.related.data) {
      expect(product.id).not.toBe("prod_urban_runner");
      expect(product.categories.map((category) => category.id)).toContain("pcat_lifestyle");
    }
  });

  it("nonexistent handle → not_found", async () => {
    expect(await load("no-such-shoe")).toEqual({ status: "not_found" });
  });

  it("a source error is an explicit error, not fallback data", async () => {
    const sources = mockSources();
    sources.catalog.getProductByHandle = async () => {
      throw new StoreError("backend_unavailable", "timeout");
    };
    expect(await load("urban-runner", "", sources)).toMatchObject({ status: "error", error: { code: "backend_unavailable" } });
    expect(errorLog).toHaveBeenCalled();
  });

  it("a recommendations error does not block the product page", async () => {
    const sources = mockSources();
    sources.catalog.listProducts = async () => {
      throw new StoreError("backend_error", "500");
    };
    const data = expectOk(await load("urban-runner", "", sources));
    expect(data.related).toMatchObject({ status: "error", error: { code: "backend_error" } });
  });
});

describe("loadProductPage (medusa mode)", () => {
  it("backend unavailable → explicit error, without falling back to mocks", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sources = createStoreSources({ mode: "medusa", backendUrl: "http://127.0.0.1:9", publishableKey: "pk_test" });
    expect(await load("urban-runner", "", sources)).toMatchObject({ status: "error", error: { code: "backend_unavailable" } });
    errorLog.mockRestore();
  });
});
