import { runCatalogQuery } from "../../catalog-query";
import { StoreError } from "../../errors";
import type {
  CatalogQuery,
  CatalogResult,
  Product,
  ProductCategory,
  ProductCollection,
  ProductList,
  ProductQuery,
} from "../../types";

/**
 * Catalog operations on already mapped domain data — shared by
 * the mock and Medusa adapters so both modes give identical semantics
 * (`ids` order, collection membership, category filter, pagination).
 */
export interface CatalogData {
  /** In “recommended” order. */
  products: Product[];
  /** Only public, sorted by `rank`. */
  categories: ProductCategory[];
  collections: ProductCollection[];
  /** Collection membership (curated order); collections may overlap. */
  collectionProductIds: ReadonlyMap<string, readonly string[]>;
}

export function assertValidPagination(limit: number | undefined, offset: number | undefined): void {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new StoreError("invalid_input", `"limit" must be a non-negative integer, received ${limit}`);
  }
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
    throw new StoreError("invalid_input", `"offset" must be a non-negative integer, received ${offset}`);
  }
}

export function productsForCollection(catalog: CatalogData, collectionId: string): Product[] {
  const ids = catalog.collectionProductIds.get(collectionId);
  if (!ids) throw new StoreError("not_found", `Collection "${collectionId}" not found`);
  return ids.map((id) => {
    const product = catalog.products.find((candidate) => candidate.id === id);
    if (!product) {
      throw new StoreError("invalid_data", `Collection "${collectionId}" references unknown product "${id}"`);
    }
    return product;
  });
}

export function listCatalogProducts(catalog: CatalogData, query: ProductQuery = {}): ProductList {
  assertValidPagination(query.limit, query.offset);

  let products: Product[] = query.collectionId ? productsForCollection(catalog, query.collectionId) : catalog.products;

  if (query.ids) {
    const ids = query.ids;
    // Like the `id` filter in the Store API: we return existing products in the order of the IDs.
    products = ids.flatMap((id) => products.filter((product) => product.id === id));
  }

  if (query.categoryId) {
    const categoryId = query.categoryId;
    if (!catalog.categories.some((category) => category.id === categoryId)) {
      throw new StoreError("not_found", `Category "${categoryId}" not found`);
    }
    products = products.filter((product) => product.categories.some((category) => category.id === categoryId));
  }

  const offset = query.offset ?? 0;
  const end = query.limit === undefined ? undefined : offset + query.limit;
  return { products: products.slice(offset, end), count: products.length };
}

export function searchCatalogData(catalog: CatalogData, query: CatalogQuery): CatalogResult {
  assertValidPagination(query.limit, query.offset);
  const scope = query.collectionId ? productsForCollection(catalog, query.collectionId) : catalog.products;
  return runCatalogQuery(scope, query, catalog.categories);
}

export function findCollection(catalog: CatalogData, key: "id" | "handle", value: string): ProductCollection {
  const collection = catalog.collections.find((candidate) => candidate[key] === value);
  if (!collection) {
    throw new StoreError("not_found", key === "id" ? `Collection "${value}" not found` : `Collection with handle "${value}" not found`);
  }
  return collection;
}
