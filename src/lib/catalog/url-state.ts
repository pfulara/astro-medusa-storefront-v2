import { normalizeText } from "@/lib/store/catalog-query";
import type { CatalogQuery, CatalogSort } from "@/lib/store/types";

/**
 * Catalog state in the URL — a typed parser and serializer.
 *
 * Parameters (all optional, default values are omitted from the URL):
 * - `q`            — search (trim, max. 100 characters)
 * - `category`     — category handles, comma-separated (`lifestyle,retro`)
 * - `color`        — color values, comma-separated (`Black,White`)
 * - `size`         — size values, comma-separated (`41,42`)
 * - `availability` — `in-stock`
 * - `customizable` — `true`
 * - `sort`         — `recommended` (default) | `price-asc` | `price-desc` | `name-asc`
 * - `page`         — number ≥ 1 (default 1)
 *
 * The parser accepts repeated values (`color=a&color=b`, e.g. from a GET form)
 * and comma-separated ones. Invalid or unknown values are dropped;
 * unknown parameters are ignored. The serializer returns the canonical form (fixed
 * order, sorted values, no default values) — a fixed point:
 * `serialize(parse(serialize(s))) === serialize(s)`.
 */

export const CATALOG_SORTS = ["recommended", "price-asc", "price-desc", "name-asc"] as const satisfies readonly CatalogSort[];
export const MAX_QUERY_LENGTH = 100;
/** Upper limit on the values of a single parameter — protects against uncontrolled URL growth. */
const MAX_VALUES_PER_PARAM = 20;

export interface CatalogUrlState {
  q: string;
  /** Category handle. */
  categories: string[];
  colors: string[];
  sizes: string[];
  inStock: boolean;
  customizable: boolean;
  sort: CatalogSort;
  page: number;
}

/** Allowed values (from the catalog scope facets) — in canonical form. */
export interface CatalogVocabulary {
  categories: readonly { id: string; handle: string }[];
  colors: readonly string[];
  sizes: readonly string[];
}

export const DEFAULT_CATALOG_STATE: Readonly<CatalogUrlState> = Object.freeze({
  q: "",
  categories: [],
  colors: [],
  sizes: [],
  inStock: false,
  customizable: false,
  sort: "recommended",
  page: 1,
});

function readList(params: URLSearchParams, key: string): string[] {
  return params
    .getAll(key)
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .slice(0, MAX_VALUES_PER_PARAM * 2);
}

/** Maps values to canonical ones from the vocabulary (case-insensitive), in vocabulary order. */
function canonicalize(values: readonly string[], allowed: readonly string[]): string[] {
  const requested = new Set(values.map(normalizeText));
  return allowed.filter((value) => requested.has(normalizeText(value))).slice(0, MAX_VALUES_PER_PARAM);
}

function readPage(value: string | null): number {
  if (value === null || !/^\d{1,6}$/.test(value)) return 1;
  const page = Number.parseInt(value, 10);
  return page >= 1 ? page : 1;
}

function readSort(value: string | null): CatalogSort {
  return CATALOG_SORTS.find((sort) => sort === value) ?? "recommended";
}

export function parseCatalogUrl(params: URLSearchParams, vocabulary: CatalogVocabulary): CatalogUrlState {
  return {
    q: (params.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH).trim(),
    categories: canonicalize(
      readList(params, "category"),
      vocabulary.categories.map((category) => category.handle),
    ),
    colors: canonicalize(readList(params, "color"), vocabulary.colors),
    sizes: canonicalize(readList(params, "size"), vocabulary.sizes),
    inStock: params.get("availability") === "in-stock",
    customizable: params.get("customizable") === "true",
    sort: readSort(params.get("sort")),
    page: readPage(params.get("page")),
  };
}

const encodeValue = (value: string) => encodeURIComponent(value);

/**
 * Canonical query string (without `?`). Commas separating values are not
 * encoded so the URL stays readable and shareable.
 */
export function serializeCatalogState(state: CatalogUrlState): string {
  const parts: string[] = [];
  if (state.q) parts.push(`q=${encodeValue(state.q)}`);
  if (state.categories.length > 0) parts.push(`category=${state.categories.map(encodeValue).join(",")}`);
  if (state.colors.length > 0) parts.push(`color=${state.colors.map(encodeValue).join(",")}`);
  if (state.sizes.length > 0) parts.push(`size=${state.sizes.map(encodeValue).join(",")}`);
  if (state.inStock) parts.push("availability=in-stock");
  if (state.customizable) parts.push("customizable=true");
  if (state.sort !== "recommended") parts.push(`sort=${state.sort}`);
  if (state.page > 1) parts.push(`page=${state.page}`);
  return parts.join("&");
}

export type CatalogParamName = "q" | "category" | "color" | "size" | "availability" | "customizable" | "sort" | "page";

/**
 * Name–value pairs of the state (canonical, without default values) — for hidden
 * GET form fields, so that without JS the form does not drop parameters it does not edit.
 */
export function catalogParamEntries(
  state: CatalogUrlState,
  exclude: readonly CatalogParamName[] = [],
): [CatalogParamName, string][] {
  const entries: [CatalogParamName, string][] = [];
  if (state.q) entries.push(["q", state.q]);
  if (state.categories.length > 0) entries.push(["category", state.categories.join(",")]);
  if (state.colors.length > 0) entries.push(["color", state.colors.join(",")]);
  if (state.sizes.length > 0) entries.push(["size", state.sizes.join(",")]);
  if (state.inStock) entries.push(["availability", "in-stock"]);
  if (state.customizable) entries.push(["customizable", "true"]);
  if (state.sort !== "recommended") entries.push(["sort", state.sort]);
  if (state.page > 1) entries.push(["page", String(state.page)]);
  return entries.filter(([name]) => !exclude.includes(name));
}

export function catalogHref(pathname: string, state: CatalogUrlState): string {
  const query = serializeCatalogState(state);
  return query ? `${pathname}?${query}` : pathname;
}

/** New state with changes applied; every criteria change (other than the page itself) returns to page 1. */
export function updateCatalogState(state: CatalogUrlState, patch: Partial<CatalogUrlState>): CatalogUrlState {
  const next = { ...state, ...patch };
  const onlyPageChanged = Object.keys(patch).every((key) => key === "page");
  return onlyPageChanged ? next : { ...next, page: patch.page ?? 1 };
}

export function countActiveFilters(state: CatalogUrlState): number {
  return (
    (state.q ? 1 : 0) +
    state.categories.length +
    state.colors.length +
    state.sizes.length +
    (state.inStock ? 1 : 0) +
    (state.customizable ? 1 : 0)
  );
}

export function toCatalogQuery(
  state: CatalogUrlState,
  vocabulary: CatalogVocabulary,
  options: { pageSize: number; collectionId?: string },
): CatalogQuery {
  const categoryIds = vocabulary.categories
    .filter((category) => state.categories.includes(category.handle))
    .map((category) => category.id);
  return {
    ...(state.q ? { q: state.q } : {}),
    ...(categoryIds.length > 0 ? { categoryIds } : {}),
    ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    ...(state.colors.length > 0 ? { colors: state.colors } : {}),
    ...(state.sizes.length > 0 ? { sizes: state.sizes } : {}),
    ...(state.inStock ? { inStockOnly: true } : {}),
    ...(state.customizable ? { customizableOnly: true } : {}),
    sort: state.sort,
    limit: options.pageSize,
    offset: (state.page - 1) * options.pageSize,
  };
}
