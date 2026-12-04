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
import { CATALOG_PAGE_SIZE, loadCatalogPage, type CatalogPageData } from "@/lib/catalog/catalog-page";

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

const load = (path: string, collectionHandle?: string, sources = mockSources()) =>
  loadCatalogPage({
    url: new URL(path, "http://localhost"),
    sources,
    ...(collectionHandle ? { collectionHandle } : {}),
  });

function expectOk(data: CatalogPageData): Extract<CatalogPageData, { status: "ok" }> {
  if (data.status !== "ok") throw new Error(`Expected ok, got ${data.status}`);
  return data;
}

describe("loadCatalogPage (mock mode)", () => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => errorLog.mockRestore());

  it("loads the first Explore page with facets", async () => {
    const data = expectOk(await load("/explore"));
    expect(data.result.count).toBe(13);
    expect(data.result.products).toHaveLength(CATALOG_PAGE_SIZE);
    expect(data.totalPages).toBe(2);
    expect(data.vocabulary.categories.map((category) => category.handle)).toEqual(["lifestyle", "running", "outdoor", "retro", "accessories"]);
  });

  it("Explore with a single category returns category data (category page); otherwise `category` is null", async () => {
    expect(expectOk(await load("/explore?category=running")).category).toMatchObject({ handle: "running", name: "Running" });
    expect(expectOk(await load("/explore")).category).toBeNull();
    expect(expectOk(await load("/explore?category=lifestyle,running")).category).toBeNull();
    expect(expectOk(await load("/collections/new-arrivals?category=lifestyle", "new-arrivals")).category).toBeNull();
  });

  it("the second page contains the remaining products without duplicates", async () => {
    const first = expectOk(await load("/explore"));
    const second = expectOk(await load("/explore?page=2"));
    const ids = [...first.result.products, ...second.result.products].map((product) => product.id);
    expect(second.result.products).toHaveLength(4);
    expect(new Set(ids).size).toBe(13);
  });

  it("redirects non-canonical and invalid parameters", async () => {
    expect(await load("/explore?color=stone&color=WHEAT")).toEqual({ status: "redirect", location: "/explore?color=Stone,Wheat" });
    expect(await load("/explore?sort=xyz&page=0&foo=1")).toEqual({ status: "redirect", location: "/explore" });
    expect(await load("/explore?q=urban+runner")).toEqual({ status: "redirect", location: "/explore?q=urban%20runner" });
  });

  it("an out-of-range page number redirects to the last page", async () => {
    expect(await load("/explore?page=7")).toEqual({ status: "redirect", location: "/explore?page=2" });
    expect(await load("/explore?q=zzz&page=3")).toEqual({ status: "redirect", location: "/explore?q=zzz" });
  });

  it("the canonical URL restores the same state (no redirect)", async () => {
    const data = expectOk(await load("/explore?category=lifestyle,running&color=Black%20%2F%20White,Cloud%20White&availability=in-stock&sort=price-desc"));
    expect(data.state).toMatchObject({ categories: ["lifestyle", "running"], colors: ["Black / White", "Cloud White"], inStock: true, sort: "price-desc" });
    const prices = data.result.products.map((product) => product.priceRange?.min.amount ?? 0);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
  });

  it("no results is a valid state, not an error", async () => {
    const data = expectOk(await load("/explore?q=zzz-nothing"));
    expect(data.result.count).toBe(0);
    expect(data.totalPages).toBe(1);
  });

  it("a collection page limits the scope and facets to the collection", async () => {
    const data = expectOk(await load("/collections/trail-series", "trail-series"));
    expect(data.collection?.title).toBe("Trail Series");
    expect(data.result.products.map((product) => product.handle)).toEqual(["terra-trail", "summit-ridge"]);
    expect(data.vocabulary.categories.map((category) => category.handle)).toEqual(["outdoor"]);
  });

  it("nonexistent collection → not_found", async () => {
    expect(await load("/collections/nope", "nope")).toEqual({ status: "not_found" });
  });

  it("a source error is an explicit error, not an empty list", async () => {
    const sources = mockSources();
    sources.catalog.searchCatalog = async () => {
      throw new StoreError("backend_unavailable", "timeout");
    };
    const data = await load("/explore", undefined, sources);
    expect(data).toMatchObject({ status: "error", error: { code: "backend_unavailable" } });
    expect(errorLog).toHaveBeenCalled();
  });
});

describe("loadCatalogPage (medusa mode)", () => {
  it("unavailable backend → explicit error, no fallback to mocks", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Port 9 (discard) — connection refused immediately; the test does not depend on a local Medusa.
    const sources = createStoreSources({ mode: "medusa", backendUrl: "http://127.0.0.1:9", publishableKey: "pk_test" });
    expect(await load("/explore", undefined, sources)).toMatchObject({ status: "error", error: { code: "backend_unavailable" } });
    expect(await load("/collections/new-arrivals", "new-arrivals", sources)).toMatchObject({
      status: "error",
      error: { code: "backend_unavailable" },
    });
    errorLog.mockRestore();
  });
});
