import type { CatalogSource } from "../../contracts";
import { StoreError } from "../../errors";
import type { Product, ProductCategory, ProductCollection } from "../../types";
import { asObject, readOptionalObject, readOptionalString, type JsonObject } from "../../validation";
import {
  type CatalogData,
  findCollection,
  listCatalogProducts,
  searchCatalogData,
} from "../shared/catalog-data";
import {
  isPublicCategory,
  mapStoreApiCategory,
  mapStoreApiCollection,
  mapStoreApiProduct,
  readListEnvelope,
} from "../shared/store-api";
import { createMedusaClient, type MedusaClient, type MedusaClientConfig } from "./client";
import { createRegionResolver, type RegionResolver } from "./region";

/**
 * Catalog from the Medusa Store API v2. Mapping through the same functions as in
 * mock mode (`shared/store-api.ts`), catalog operations — through `shared/catalog-data.ts`.
 *
 * Endpoints used (Store API v2, `x-publishable-api-key` header):
 * - `GET /store/regions` — region for pricing (`calculated_price` requires `region_id`),
 * - `GET /store/products` — `region_id`, `handle`, `fields`, `limit`/`offset`,
 * - `GET /store/product-categories`, `GET /store/collections`.
 *
 * Decisions:
 * - The Store API does not filter by variant options (color, size) or availability,
 *   nor sort by price, and facets need the whole scope. The adapter therefore fetches
 *   the entire published catalog (paginating by `PAGE_SIZE`, safety limit
 *   `MAX_PRODUCTS`) and runs the query locally. For a large
 *   catalog the proper solution is a search engine.
 * - A short cache (`cacheTtlMs`) shares one catalog fetch between the queries
 *   of a single page (e.g. category tiles). Errors are not cached, and the product
 *   page fetches the product with a separate request (fresh prices and stock).
 * - Collection membership: `collection.metadata.product_ids` (curated list,
 *   collections may overlap — the same convention as in the mocks). Without this list
 *   — the native `product.collection_id`.
 * - Region: shared with the cart (`region.ts`) — catalog and cart prices
 *   come from the same region.
 */

export interface MedusaCatalogConfig extends MedusaClientConfig {
  /** Catalog cache lifetime; 0 disables the cache (tests). */
  cacheTtlMs?: number;
}

const PAGE_SIZE = 100;
const MAX_PRODUCTS = 1000;
const DEFAULT_CACHE_TTL_MS = 10_000;

/** Fields required by `mapStoreApiProduct` (prices, stock, options, categories, images, metadata). */
const PRODUCT_FIELDS = [
  "*variants.calculated_price",
  "+variants.inventory_quantity",
  "*variants.options",
  "*options",
  "*options.values",
  "*categories",
  "*images",
  "+metadata",
].join(",");
const CATEGORY_FIELDS = "id,name,handle,description,rank,parent_category_id,is_active,is_internal,metadata";
const COLLECTION_FIELDS = "id,title,handle,metadata";

function query(params: Record<string, string | number>): string {
  return new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString();
}

/** Small cache with in-flight request deduplication; a rejected promise does not stay in the cache. */
function createCached<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let entry: { value: Promise<T>; expiresAt: number } | null = null;
  return () => {
    const now = Date.now();
    if (entry && now < entry.expiresAt) return entry.value;
    const value = load();
    entry = { value, expiresAt: ttlMs > 0 ? now + ttlMs : now };
    value.catch(() => {
      if (entry?.value === value) entry = null;
    });
    return value;
  };
}

/** “recommended” order: newest first; ties (batch import) are broken by handle. */
function compareRawProducts(a: JsonObject, b: JsonObject): number {
  const createdA = typeof a["created_at"] === "string" ? a["created_at"] : "";
  const createdB = typeof b["created_at"] === "string" ? b["created_at"] : "";
  if (createdA !== createdB) return createdA < createdB ? 1 : -1;
  const handleA = typeof a["handle"] === "string" ? a["handle"] : "";
  const handleB = typeof b["handle"] === "string" ? b["handle"] : "";
  return handleA.localeCompare(handleB, "en");
}

function readCount(raw: unknown, path: string): number | null {
  const value = asObject(raw, path)["count"];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function createMedusaCatalogSource(
  config: MedusaCatalogConfig,
  client: MedusaClient = createMedusaClient(config),
  regionId: RegionResolver = createRegionResolver(client),
): CatalogSource {
  const ttl = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;

  async function fetchProducts(params: Record<string, string | number>, operation: string): Promise<JsonObject[]> {
    const region = await regionId();
    const collected: JsonObject[] = [];
    for (let offset = 0; offset < MAX_PRODUCTS; offset += PAGE_SIZE) {
      const raw = await client.request(
        "GET",
        `/store/products?${query({ ...params, region_id: region, fields: PRODUCT_FIELDS, limit: PAGE_SIZE, offset })}`,
      );
      const page = readListEnvelope(raw, "products", operation).map((item, index) => asObject(item, `${operation}[${offset + index}]`));
      collected.push(...page);
      const count = readCount(raw, operation);
      if (page.length < PAGE_SIZE || (count !== null && collected.length >= count)) return collected;
    }
    console.warn(`[store] ${operation}: catalog truncated at ${MAX_PRODUCTS} products`);
    return collected;
  }

  async function loadCategories(): Promise<ProductCategory[]> {
    const raw = await client.request("GET", `/store/product-categories?${query({ fields: CATEGORY_FIELDS, limit: 200 })}`);
    return readListEnvelope(raw, "product_categories", "GET /store/product-categories")
      .filter((item, index) => isPublicCategory(item, `product_categories[${index}]`))
      .map((item, index) => mapStoreApiCategory(item, `product_categories[${index}]`))
      .sort((a, b) => a.rank - b.rank);
  }

  async function loadCatalog(): Promise<CatalogData> {
    const [rawProducts, categories, rawCollections] = await Promise.all([
      fetchProducts({}, "GET /store/products"),
      loadCategories(),
      client
        .request("GET", `/store/collections?${query({ fields: COLLECTION_FIELDS, limit: 200 })}`)
        .then((raw) => readListEnvelope(raw, "collections", "GET /store/collections")),
    ]);

    const products: Product[] = [...rawProducts]
      .sort(compareRawProducts)
      .map((raw, index) => mapStoreApiProduct(raw, `products[${index}]`));
    const known = new Set(products.map((product) => product.id));
    const collections: ProductCollection[] = [];
    const collectionProductIds = new Map<string, readonly string[]>();

    rawCollections.forEach((raw, index) => {
      const path = `collections[${index}]`;
      const collection = mapStoreApiCollection(raw, path);
      collections.push(collection);
      const metadata = readOptionalObject(asObject(raw, path), "metadata", path);
      const curated = metadata?.["product_ids"];
      if (Array.isArray(curated)) {
        const ids = curated.filter((id): id is string => typeof id === "string");
        // The list in metadata is editable in the dashboard; a product may have been withdrawn from sale.
        const missing = ids.filter((id) => !known.has(id));
        if (missing.length) console.warn(`[store] ${path}.metadata.product_ids: skipping unavailable products ${missing.join(", ")}`);
        collectionProductIds.set(collection.id, ids.filter((id) => known.has(id)));
      } else {
        collectionProductIds.set(
          collection.id,
          products.filter((product) => product.collectionId === collection.id).map((product) => product.id),
        );
      }
    });

    return { products, categories, collections, collectionProductIds };
  }

  // Cached results are returned as copies — a consumer cannot change the shared state.
  const catalog = createCached(ttl, loadCatalog);

  return {
    async listProducts(productQuery = {}) {
      return structuredClone(listCatalogProducts(await catalog(), productQuery));
    },

    async getProductByHandle(handle) {
      const [raw] = await fetchProducts({ handle }, "GET /store/products?handle");
      if (!raw || readOptionalString(raw, "handle", "product") !== handle) {
        throw new StoreError("not_found", `Product with handle "${handle}" not found`);
      }
      return mapStoreApiProduct(raw);
    },

    async listCategories() {
      return structuredClone((await catalog()).categories);
    },

    async listCollections() {
      return structuredClone((await catalog()).collections);
    },

    async getCollectionById(id) {
      return structuredClone(findCollection(await catalog(), "id", id));
    },

    async getCollectionByHandle(handle) {
      return structuredClone(findCollection(await catalog(), "handle", handle));
    },

    async searchCatalog(catalogQuery) {
      return structuredClone(searchCatalogData(await catalog(), catalogQuery));
    },
  };
}
