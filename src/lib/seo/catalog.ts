import { catalogHref, DEFAULT_CATALOG_STATE, type CatalogUrlState } from "@/lib/catalog/url-state";

/**
 * Indexing of catalog pages (Explore, category, collection).
 *
 * Every filter combination has its own URL (shareable link), but only pages with
 * stable, descriptive content reach the index — otherwise the search engine receives
 * thousands of nearly identical pages (crawl budget, duplicates). Rules:
 *
 * - scope without filters (Explore, collection) and Explore with exactly one category
 *   (category page, `/explore?category=…`) → indexed, canonical to itself;
 * - subsequent pagination pages → indexed with their own canonical (Google's recommendation:
 *   do not point the canonical of pages 2+ to page 1) and `prev`/`next`;
 * - sorting alone creates no new content → canonical to the unsorted version
 *   (to page 1, because the pagination depends on the order);
 * - search, color, size, availability, “customizable”, multiple categories
 *   or a category within a collection → `noindex, follow` without canonical (product
 *   links are still followed; no conflicting noindex + canonical signals).
 */

export interface CatalogSeoInput {
  /** Scope path, e.g. `/explore` or `/collections/new-arrivals`. */
  basePath: string;
  state: CatalogUrlState;
  totalPages: number;
  /** The scope is a collection — a category within a collection is a filter, not a category page. */
  isCollection: boolean;
}

export interface CatalogSeo {
  indexable: boolean;
  /** Canonical path (with query); `null` for pages excluded from the index. */
  canonicalPath: string | null;
  prevPath: string | null;
  nextPath: string | null;
}

function hasFacetFilters(state: CatalogUrlState, isCollection: boolean): boolean {
  return (
    state.q !== "" ||
    state.colors.length > 0 ||
    state.sizes.length > 0 ||
    state.inStock ||
    state.customizable ||
    state.categories.length > 1 ||
    (isCollection && state.categories.length > 0)
  );
}

export function getCatalogSeo(input: CatalogSeoInput): CatalogSeo {
  const { basePath, state, totalPages, isCollection } = input;
  if (hasFacetFilters(state, isCollection)) {
    return { indexable: false, canonicalPath: null, prevPath: null, nextPath: null };
  }

  const base: CatalogUrlState = { ...DEFAULT_CATALOG_STATE, categories: [...state.categories] };
  const sorted = state.sort !== DEFAULT_CATALOG_STATE.sort;
  const page = sorted ? 1 : state.page;
  const href = (target: number) => catalogHref(basePath, { ...base, page: target });

  return {
    indexable: true,
    canonicalPath: href(page),
    // The sorted version is not canonical — `prev`/`next` only on canonical pages.
    prevPath: !sorted && page > 1 ? href(page - 1) : null,
    nextPath: !sorted && page < totalPages ? href(page + 1) : null,
  };
}
