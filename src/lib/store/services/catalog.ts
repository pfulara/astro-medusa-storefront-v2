import type { StoreSources } from "../contracts";
import { getStoreSources } from "../factory";
import type {
  CatalogQuery,
  CatalogResult,
  Product,
  ProductCategory,
  ProductCollection,
  ProductList,
  ProductQuery,
} from "../types";

/**
 * Catalog services — the public API for pages and components.
 * The `sources` parameter is for tests; by default the active mode's sources are used.
 */

export function getProducts(query: ProductQuery = {}, sources: StoreSources = getStoreSources()): Promise<ProductList> {
  return sources.catalog.listProducts(query);
}

export function getProductByHandle(handle: string, sources: StoreSources = getStoreSources()): Promise<Product> {
  return sources.catalog.getProductByHandle(handle);
}

export function getCategories(sources: StoreSources = getStoreSources()): Promise<ProductCategory[]> {
  return sources.catalog.listCategories();
}

export function getCollections(sources: StoreSources = getStoreSources()): Promise<ProductCollection[]> {
  return sources.catalog.listCollections();
}

export function getCollectionById(id: string, sources: StoreSources = getStoreSources()): Promise<ProductCollection> {
  return sources.catalog.getCollectionById(id);
}

export function getCollectionByHandle(
  handle: string,
  sources: StoreSources = getStoreSources(),
): Promise<ProductCollection> {
  return sources.catalog.getCollectionByHandle(handle);
}

/** Catalog browsing with filters, sorting, pagination and facets. */
export function searchCatalog(query: CatalogQuery, sources: StoreSources = getStoreSources()): Promise<CatalogResult> {
  return sources.catalog.searchCatalog(query);
}

/** Collection products in curated order. */
export function getCollectionProducts(
  collectionId: string,
  limit?: number,
  sources: StoreSources = getStoreSources(),
): Promise<ProductList> {
  return sources.catalog.listProducts(limit === undefined ? { collectionId } : { collectionId, limit });
}
