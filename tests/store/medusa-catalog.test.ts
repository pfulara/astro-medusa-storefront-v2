import { afterEach, describe, expect, it, vi } from "vitest";
import categoriesJson from "@/data/mock/categories.json";
import collectionsJson from "@/data/mock/collections.json";
import productsJson from "@/data/mock/products.json";
import { createMedusaCatalogSource } from "@/lib/store/adapters/medusa/catalog";
import { createMedusaMerchandisingSource } from "@/lib/store/adapters/medusa/merchandising";
import { createMedusaReviewsSource } from "@/lib/store/adapters/medusa/reviews";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import type { CatalogQuery } from "@/lib/store/types";

/**
 * Medusa catalog adapter on a Store API HTTP mock built from the mocks (shaped like
 * the `/store/products`, `/store/collections`, `/store/product-categories` responses).
 * The same data → the same semantics as the mock adapter; no running backend.
 */

type Json = Record<string, unknown>;
interface Call {
  path: string;
  params: URLSearchParams;
  headers: Headers;
}

interface FakeOptions {
  products?: Json[];
  collections?: Json[];
  regions?: Json[];
  /** Path → HTTP error status. */
  fail?: Record<string, number>;
}

const PRODUCTS: Json[] = productsJson.products;
const COLLECTIONS: Json[] = collectionsJson.collections;
const CATEGORIES: Json[] = categoriesJson.product_categories;

function createFakeStoreApi(options: FakeOptions = {}) {
  const products = options.products ?? PRODUCTS;
  const collections = options.collections ?? COLLECTIONS;
  const regions = options.regions ?? [{ id: "reg_eu" }];
  const calls: Call[] = [];

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push({ path: url.pathname, params: url.searchParams, headers: new Headers(init?.headers) });
    const status = options.fail?.[url.pathname];
    if (status) return json({ type: "unexpected_state", message: "boom" }, status);

    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    switch (url.pathname) {
      case "/store/regions":
        return json({ regions, count: regions.length });
      case "/store/products": {
        const handle = url.searchParams.get("handle");
        const matching = handle ? products.filter((product) => product["handle"] === handle) : products;
        return json({ products: matching.slice(offset, offset + limit), count: matching.length, offset, limit });
      }
      case "/store/product-categories":
        return json({ product_categories: CATEGORIES, count: CATEGORIES.length });
      case "/store/collections":
        return json({ collections, count: collections.length });
      default:
        return json({ type: "not_found", message: "Not found" }, 404);
    }
  };

  return { fetch, calls };
}

function setup(options: FakeOptions = {}, cacheTtlMs = 0) {
  const fake = createFakeStoreApi(options);
  const source = createMedusaCatalogSource({
    backendUrl: "http://medusa.test/",
    publishableKey: "pk_test",
    fetch: fake.fetch,
    cacheTtlMs,
  });
  return { ...fake, source };
}

const ids = (products: { id: string }[]) => products.map((product) => product.id);
const sorted = (values: string[]) => [...values].sort();

afterEach(() => vi.restoreAllMocks());

describe("MedusaCatalogSource — requests", () => {
  it("sends the publishable key, region_id and the fields needed for mapping", async () => {
    const { source, calls } = setup();
    await source.listProducts();
    const productCall = calls.find((call) => call.path === "/store/products");
    expect(productCall?.headers.get("x-publishable-api-key")).toBe("pk_test");
    expect(productCall?.params.get("region_id")).toBe("reg_eu");
    expect(productCall?.params.get("fields")).toContain("*variants.calculated_price");
    expect(productCall?.params.get("fields")).toContain("+variants.inventory_quantity");
    expect(productCall?.params.get("fields")).toContain("+metadata");
  });

  it("fetches the whole catalog in pages of 100 products", async () => {
    const base = PRODUCTS[0] ?? {};
    const many = Array.from({ length: 230 }, (_, index) => ({ ...base, id: `prod_${index}`, handle: `p-${String(index).padStart(3, "0")}` }));
    const { source, calls } = setup({ products: many, collections: [] });
    const { count } = await source.listProducts();
    expect(count).toBe(230);
    expect(calls.filter((call) => call.path === "/store/products").map((call) => call.params.get("offset"))).toEqual(["0", "100", "200"]);
  });

  it("the cache shares a single catalog fetch; ttl 0 fetches every time", async () => {
    const cached = setup({}, 60_000);
    await cached.source.listProducts();
    await cached.source.listCategories();
    await cached.source.searchCatalog({ q: "runner" });
    expect(cached.calls.filter((call) => call.path === "/store/products")).toHaveLength(1);

    const fresh = setup({}, 0);
    await fresh.source.listProducts();
    await fresh.source.listProducts();
    expect(fresh.calls.filter((call) => call.path === "/store/products")).toHaveLength(2);
  });

  it("an error is not kept in the cache", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = createFakeStoreApi({ fail: { "/store/collections": 500 } });
    let failing = true;
    const source = createMedusaCatalogSource({
      backendUrl: "http://medusa.test",
      publishableKey: "pk_test",
      cacheTtlMs: 60_000,
      fetch: (input, init) => (failing ? fake.fetch(input, init) : createFakeStoreApi().fetch(input, init)),
    });
    await expect(source.listCollections()).rejects.toMatchObject({ code: "backend_error" });
    failing = false;
    await expect(source.listCollections()).resolves.toHaveLength(COLLECTIONS.length);
  });
});

describe("MedusaCatalogSource — same semantics as the mock adapter", () => {
  const mock = createMockCatalogSource();

  it("products, categories and collections", async () => {
    const { source } = setup();
    const [medusaList, mockList] = await Promise.all([source.listProducts(), mock.listProducts()]);
    expect(sorted(ids(medusaList.products))).toEqual(sorted(ids(mockList.products)));
    expect(await source.listCategories()).toEqual(await mock.listCategories());
    expect(await source.listCollections()).toEqual(await mock.listCollections());
  });

  it("collection membership from metadata.product_ids — with curated order", async () => {
    const { source } = setup();
    for (const collection of await mock.listCollections()) {
      const query = { collectionId: collection.id };
      expect(ids((await source.listProducts(query)).products)).toEqual(ids((await mock.listProducts(query)).products));
    }
  });

  it("ids filter (identifier order), category and pagination", async () => {
    const { source } = setup();
    const queries = [
      { ids: ["prod_pace_pro", "prod_urban_runner", "prod_missing"] },
      { categoryId: "pcat_running" },
      { collectionId: "pcol_new_arrivals", limit: 3, offset: 2 },
    ];
    for (const query of queries) {
      const [medusa, expected] = await Promise.all([source.listProducts(query), mock.listProducts(query)]);
      expect(medusa.count).toBe(expected.count);
      if (!query.categoryId) expect(ids(medusa.products)).toEqual(ids(expected.products));
    }
    await expect(source.listProducts({ categoryId: "pcat_missing" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("search: counts, facets and sorting by price", async () => {
    const { source } = setup();
    const queries: CatalogQuery[] = [
      { q: "runner" },
      { colors: ["Petal Pink"], sizes: ["42"], inStockOnly: true },
      { categoryIds: ["pcat_outdoor", "pcat_retro"], sort: "price-desc" },
      { collectionId: "pcol_best_sellers", customizableOnly: true },
    ];
    for (const query of queries) {
      const [medusa, expected] = await Promise.all([source.searchCatalog(query), mock.searchCatalog(query)]);
      expect(medusa.count).toBe(expected.count);
      expect(medusa.facets).toEqual(expected.facets);
      if (query.sort === "price-desc") expect(ids(medusa.products)).toEqual(ids(expected.products));
      else expect(sorted(ids(medusa.products))).toEqual(sorted(ids(expected.products)));
    }
  });

  it("product by handle (separate request) and not_found", async () => {
    const { source, calls } = setup();
    expect(await source.getProductByHandle("urban-runner")).toEqual(await mock.getProductByHandle("urban-runner"));
    expect(calls.some((call) => call.params.get("handle") === "urban-runner")).toBe(true);
    await expect(source.getProductByHandle("missing")).rejects.toMatchObject({ code: "not_found" });
    await expect(source.getCollectionByHandle("missing")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("MedusaCatalogSource — native Medusa data and errors", () => {
  it("without metadata.product_ids a collection uses product.collection_id", async () => {
    const collections = COLLECTIONS.map((collection) => ({ ...collection, metadata: {} }));
    const { source } = setup({ collections });
    const { products } = await source.listProducts({ collectionId: "pcol_everyday" });
    const expected = PRODUCTS.filter((product) => product["collection_id"] === "pcol_everyday").map((product) => String(product["id"]));
    expect(sorted(ids(products))).toEqual(sorted(expected));
  });

  it("a product withdrawn from sale is skipped in the curated list (with a warning)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const products = PRODUCTS.filter((product) => product["id"] !== "prod_cloud_pace");
    const { source } = setup({ products });
    const { products: bestSellers } = await source.listProducts({ collectionId: "pcol_best_sellers" });
    expect(ids(bestSellers)).not.toContain("prod_cloud_pace");
    expect(warn).toHaveBeenCalled();
  });

  it("5xx response → backend_error; no region → invalid_data; no network → backend_unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(setup({ fail: { "/store/products": 500 } }).source.listProducts()).rejects.toMatchObject({ code: "backend_error" });
    await expect(setup({ regions: [] }).source.listProducts()).rejects.toMatchObject({ code: "invalid_data" });
    const offline = createMedusaCatalogSource({
      backendUrl: "http://medusa.test",
      publishableKey: "pk_test",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(offline.searchCatalog({})).rejects.toMatchObject({ code: "backend_unavailable" });
  });
});

describe("Merchandising and reviews in medusa mode", () => {
  const medusaIds = (value: string) => value.replace(/^(prod|pcol)_/, "$1_medusa_");
  const renamed = () =>
    setup({
      products: PRODUCTS.map((product) => ({ ...product, id: medusaIds(String(product["id"])) })),
      collections: collectionsJson.collections.map((collection) => ({
        ...collection,
        id: medusaIds(collection.id),
        metadata: { ...collection.metadata, product_ids: collection.metadata.product_ids.map(medusaIds) },
      })),
    });

  it("content references to collections and products are translated by handle to Medusa IDs", async () => {
    const { source } = renamed();
    const merchandising = createMedusaMerchandisingSource({ catalog: source });

    const homepage = await merchandising.getHomepageContent();
    const collectionIds = homepage.sections.flatMap((section) => (section.type === "product_collection" ? [section.collectionId] : []));
    expect(collectionIds).toEqual(["pcol_medusa_new_arrivals", "pcol_medusa_best_sellers"]);

    const winter = (await merchandising.listPromotions()).find((promotion) => promotion.id === "promo_winter_edit");
    expect(winter?.productIds).toEqual(["prod_medusa_terra_trail", "prod_medusa_summit_ridge", "prod_medusa_night_shift"]);
  });

  it("a missing collection in Medusa does not substitute demo data — the section gets not_found", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { source } = setup({ collections: [] });
    const homepage = await createMedusaMerchandisingSource({ catalog: source }).getHomepageContent();
    const section = homepage.sections.find((candidate) => candidate.type === "product_collection");
    expect(section?.type === "product_collection" && section.collectionId).toBe("pcol_new_arrivals");
    await expect(source.getCollectionById("pcol_new_arrivals")).rejects.toMatchObject({ code: "not_found" });
  });

  it("Medusa has no reviews — the list is empty", async () => {
    await expect(createMedusaReviewsSource().listReviews({ limit: 3 })).resolves.toEqual([]);
    await expect(createMedusaReviewsSource().listReviews({ limit: -1 })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
