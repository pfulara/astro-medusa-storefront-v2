import { compareMoney } from "./money";
import { getColorValues } from "./product";
import type {
  CatalogFacets,
  CatalogQuery,
  CatalogResult,
  CatalogSort,
  CategoryFacetValue,
  FacetValue,
  Product,
  ProductCategory,
  ProductVariant,
} from "./types";

/**
 * Pure catalog browsing functions: filtering, facets, sorting
 * and pagination on domain types. Used by the mock adapter; the result is
 * deterministic (ties are broken by catalog order).
 */

const COLOR_TITLES = new Set(["color", "colour"]);
const SIZE_TITLES = new Set(["size"]);

/** Normalization for comparisons: lowercase, no diacritics, single spaces. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function variantOptionValue(variant: ProductVariant, titles: ReadonlySet<string>): string | null {
  const option = variant.options.find((candidate) => titles.has(candidate.optionTitle.trim().toLowerCase()));
  return option ? option.value : null;
}

function getSizeValues(product: Product): string[] {
  const option = product.options.find((candidate) => SIZE_TITLES.has(candidate.title.trim().toLowerCase()));
  return option ? [...option.values] : [];
}

interface VariantCriteria {
  colors: ReadonlySet<string>;
  sizes: ReadonlySet<string>;
  inStockOnly: boolean;
}

/** Whether a variant exists that satisfies all variant conditions at once. */
function hasMatchingVariant(product: Product, criteria: VariantCriteria): boolean {
  if (criteria.colors.size === 0 && criteria.sizes.size === 0 && !criteria.inStockOnly) return true;
  return product.variants.some((variant) => {
    if (criteria.inStockOnly && variant.availability === "out_of_stock") return false;
    if (criteria.colors.size > 0) {
      const color = variantOptionValue(variant, COLOR_TITLES);
      if (color === null || !criteria.colors.has(normalizeText(color))) return false;
    }
    if (criteria.sizes.size > 0) {
      const size = variantOptionValue(variant, SIZE_TITLES);
      if (size === null || !criteria.sizes.has(normalizeText(size))) return false;
    }
    return true;
  });
}

function matchesText(product: Product, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = normalizeText(
    [
      product.title,
      product.subtitle ?? "",
      product.description ?? "",
      ...product.categories.map((category) => category.name),
      ...getColorValues(product),
    ].join(" "),
  );
  return tokens.every((token) => haystack.includes(token));
}

interface NormalizedCriteria {
  tokens: string[];
  categoryIds: ReadonlySet<string>;
  variant: VariantCriteria;
  customizableOnly: boolean;
}

function normalizeCriteria(query: CatalogQuery): NormalizedCriteria {
  return {
    tokens: normalizeText(query.q ?? "")
      .split(" ")
      .filter((token) => token.length > 0),
    categoryIds: new Set(query.categoryIds ?? []),
    variant: {
      colors: new Set((query.colors ?? []).map(normalizeText)),
      sizes: new Set((query.sizes ?? []).map(normalizeText)),
      inStockOnly: query.inStockOnly ?? false,
    },
    customizableOnly: query.customizableOnly ?? false,
  };
}

function matches(product: Product, criteria: NormalizedCriteria): boolean {
  if (criteria.customizableOnly && !product.customizable) return false;
  if (criteria.categoryIds.size > 0 && !product.categories.some((category) => criteria.categoryIds.has(category.id))) {
    return false;
  }
  return matchesText(product, criteria.tokens) && hasMatchingVariant(product, criteria.variant);
}

const sizeCollator = new Intl.Collator("en", { numeric: true });

/**
 * Facets with "what I get after selecting this value" counts: a value's count
 * takes into account all other filters and this value, but ignores
 * other selections within the same facet (OR within a facet).
 */
function buildFacets(
  scope: readonly Product[],
  criteria: NormalizedCriteria,
  categories: readonly ProductCategory[],
): CatalogFacets {
  const count = (override: Partial<NormalizedCriteria>) => {
    const effective = { ...criteria, ...override };
    return scope.filter((product) => matches(product, effective)).length;
  };

  const categoryIdsInScope = new Set(scope.flatMap((product) => product.categories.map((category) => category.id)));
  const categoryFacets: CategoryFacetValue[] = [...categories]
    .filter((category) => categoryIdsInScope.has(category.id))
    .sort((a, b) => a.rank - b.rank)
    .map((category) => ({
      id: category.id,
      name: category.name,
      value: category.handle,
      count: count({ categoryIds: new Set([category.id]) }),
    }));

  const distinct = (values: string[]) => {
    const seen = new Map<string, string>();
    for (const value of values) if (!seen.has(normalizeText(value))) seen.set(normalizeText(value), value);
    return [...seen.values()];
  };

  const colors: FacetValue[] = distinct(scope.flatMap(getColorValues))
    .sort((a, b) => a.localeCompare(b, "en"))
    .map((value) => ({
      value,
      count: count({ variant: { ...criteria.variant, colors: new Set([normalizeText(value)]) } }),
    }));

  const sizes: FacetValue[] = distinct(scope.flatMap(getSizeValues))
    .sort(sizeCollator.compare)
    .map((value) => ({
      value,
      count: count({ variant: { ...criteria.variant, sizes: new Set([normalizeText(value)]) } }),
    }));

  return {
    categories: categoryFacets,
    colors,
    sizes,
    inStockCount: count({ variant: { ...criteria.variant, inStockOnly: true } }),
  };
}

function compareProducts(sort: CatalogSort): ((a: Product, b: Product) => number) | null {
  switch (sort) {
    case "recommended":
      return null;
    case "name-asc":
      return (a, b) => a.title.localeCompare(b.title, "en");
    case "price-asc":
    case "price-desc": {
      const direction = sort === "price-asc" ? 1 : -1;
      return (a, b) => {
        // Products without a price always go last, regardless of direction.
        if (!a.priceRange || !b.priceRange) return a.priceRange ? -1 : b.priceRange ? 1 : 0;
        // Amounts are compared only within one currency; different currencies are grouped by code.
        if (a.priceRange.min.currencyCode !== b.priceRange.min.currencyCode) {
          return a.priceRange.min.currencyCode.localeCompare(b.priceRange.min.currencyCode);
        }
        return direction * compareMoney(a.priceRange.min, b.priceRange.min);
      };
    }
  }
}

/** Stable sort with catalog order as the tie-breaker. */
export function sortProducts(products: readonly Product[], sort: CatalogSort): Product[] {
  const comparator = compareProducts(sort);
  const indexed = products.map((product, index) => ({ product, index }));
  if (comparator) indexed.sort((a, b) => comparator(a.product, b.product) || a.index - b.index);
  return indexed.map(({ product }) => product);
}

/**
 * Runs a catalog query over a product scope (e.g. the whole catalog or
 * a collection). `categories` provide the order and names of category facets.
 */
export function runCatalogQuery(
  scope: readonly Product[],
  query: CatalogQuery,
  categories: readonly ProductCategory[],
): CatalogResult {
  const criteria = normalizeCriteria(query);
  const matching = sortProducts(
    scope.filter((product) => matches(product, criteria)),
    query.sort ?? "recommended",
  );
  const offset = query.offset ?? 0;
  const end = query.limit === undefined ? undefined : offset + query.limit;

  return {
    products: matching.slice(offset, end),
    count: matching.length,
    facets: buildFacets(scope, criteria, categories),
  };
}
