import type { StoreSources } from "@/lib/store/contracts";
import { isStoreError, toStoreError, getStoreErrorMessage, type StoreErrorCode } from "@/lib/store/errors";
import { getStoreSources } from "@/lib/store/factory";
import type { CatalogResult, ProductCategory, ProductCollection } from "@/lib/store/types";
import {
  catalogHref,
  parseCatalogUrl,
  serializeCatalogState,
  toCatalogQuery,
  updateCatalogState,
  type CatalogUrlState,
  type CatalogVocabulary,
} from "./url-state";

/**
 * Loading the catalog page (Explore / collection) from the URL — independent of Astro,
 * so it can be tested. Order:
 * 1. collection (for /collections/[handle]) — missing → `not_found`,
 * 2. dictionary of allowed values from the scope facets (without filters),
 * 3. URL parsing and redirect to the canonical form if needed,
 * 4. query; page number out of range → redirect to the last page,
 * 5. Explore with a single category — category data (heading and SEO of the category page).
 */

export const CATALOG_PAGE_SIZE = 9;

export type CatalogPageData =
  | { status: "redirect"; location: string }
  | { status: "not_found" }
  | { status: "error"; error: { code: StoreErrorCode; message: string } }
  | {
      status: "ok";
      collection: ProductCollection | null;
      /** Category when Explore is narrowed to exactly one category (category page). */
      category: ProductCategory | null;
      state: CatalogUrlState;
      vocabulary: CatalogVocabulary;
      result: CatalogResult;
      totalPages: number;
      pageSize: number;
    };

export interface LoadCatalogPageOptions {
  url: URL;
  collectionHandle?: string;
  sources?: StoreSources;
  pageSize?: number;
}

export async function loadCatalogPage(options: LoadCatalogPageOptions): Promise<CatalogPageData> {
  const sources = options.sources ?? getStoreSources();
  const pageSize = options.pageSize ?? CATALOG_PAGE_SIZE;
  const { url } = options;

  try {
    const collection = options.collectionHandle
      ? await sources.catalog.getCollectionByHandle(options.collectionHandle)
      : null;
    const scope = collection ? { collectionId: collection.id } : {};

    const { facets } = await sources.catalog.searchCatalog({ ...scope, limit: 0 });
    const vocabulary: CatalogVocabulary = {
      categories: facets.categories.map((category) => ({ id: category.id, handle: category.value })),
      colors: facets.colors.map((facet) => facet.value),
      sizes: facets.sizes.map((facet) => facet.value),
    };

    const state = parseCatalogUrl(url.searchParams, vocabulary);
    const canonicalSearch = serializeCatalogState(state);
    if (url.search.replace(/^\?/, "") !== canonicalSearch) {
      return { status: "redirect", location: catalogHref(url.pathname, state) };
    }

    const result = await sources.catalog.searchCatalog(toCatalogQuery(state, vocabulary, { pageSize, ...scope }));
    const totalPages = Math.max(1, Math.ceil(result.count / pageSize));
    if (state.page > totalPages) {
      return { status: "redirect", location: catalogHref(url.pathname, updateCatalogState(state, { page: totalPages })) };
    }

    const categoryHandle = !collection && state.categories.length === 1 ? state.categories[0] : undefined;
    const category = categoryHandle
      ? ((await sources.catalog.listCategories()).find((candidate) => candidate.handle === categoryHandle) ?? null)
      : null;

    return { status: "ok", collection, category, state, vocabulary, result, totalPages, pageSize };
  } catch (error) {
    if (isStoreError(error) && error.code === "not_found" && options.collectionHandle) return { status: "not_found" };
    const storeError = toStoreError(error);
    console.error(`[store] catalog page ${url.pathname} failed (${storeError.code}): ${storeError.message}`);
    return { status: "error", error: { code: storeError.code, message: getStoreErrorMessage(storeError.code) } };
  }
}
