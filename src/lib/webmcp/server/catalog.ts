import { loadCatalogPage, type CatalogPageData } from "@/lib/catalog/catalog-page";
import type { CatalogVocabulary } from "@/lib/catalog/url-state";
import { normalizeText } from "@/lib/store/catalog-query";
import type { StoreSources } from "@/lib/store/contracts";
import { getStoreErrorMessage, httpStatusForStoreError } from "@/lib/store/errors";
import { getStoreSources } from "@/lib/store/factory";
import { formatMoney, isPriceRangeSingle } from "@/lib/store/money";
import { canOpenCustomizer, getColorValues, isSoldOut } from "@/lib/store/product";
import type { Product } from "@/lib/store/types";
import { plainText, toolError } from "../result";
import { readFailure, type ReadOutput } from "./response";

/**
 * Catalog for agents (`GET /api/catalog`): the same parameters, rules and page size as
 * `/explore` and `/collections/[handle]`, as compact JSON. A filter value the store
 * does not know is reported in `ignored_filters` — the page drops it silently.
 */

export interface CatalogReadInput {
  url: URL;
  locale: string;
  sources?: StoreSources;
}

/** Normalization of the parameters, then the page number beyond the last page. */
const MAX_REDIRECTS = 3;

export function productPriceText(product: Product, locale: string): string | null {
  const range = product.priceRange;
  if (!range) return null;
  const min = plainText(formatMoney(range.min, locale));
  return isPriceRangeSingle(range) ? min : `from ${min}`;
}

function productSummary(product: Product, locale: string) {
  return {
    handle: product.handle,
    title: product.title,
    price: productPriceText(product, locale),
    colors: getColorValues(product),
    in_stock: !isSoldOut(product),
    customizable: canOpenCustomizer(product),
  };
}

function ignoredFilters(params: URLSearchParams, vocabulary: CatalogVocabulary): string[] {
  const allowed: [string, readonly string[]][] = [
    ["category", vocabulary.categories.map((category) => category.handle)],
    ["color", vocabulary.colors],
    ["size", vocabulary.sizes],
  ];
  return allowed.flatMap(([name, values]) => {
    const known = new Set(values.map(normalizeText));
    return params
      .getAll(name)
      .flatMap((value) => value.split(","))
      .map((value) => value.trim())
      .filter((value) => value !== "" && !known.has(normalizeText(value)))
      .map((value) => `${name}: ${value}`);
  });
}

export async function readCatalog(input: CatalogReadInput): Promise<ReadOutput> {
  const sources = input.sources ?? getStoreSources();
  const params = new URLSearchParams(input.url.searchParams);
  const collectionHandle = params.get("collection")?.trim() || null;
  params.delete("collection");

  try {
    const pageUrl = new URL(collectionHandle ? `/collections/${encodeURIComponent(collectionHandle)}` : "/explore", input.url);
    pageUrl.search = params.toString();
    let url = pageUrl;
    let data: CatalogPageData;
    let redirects = 0;
    do {
      data = await loadCatalogPage({ url, sources, ...(collectionHandle ? { collectionHandle } : {}) });
      if (data.status === "redirect") url = new URL(data.location, input.url);
      redirects += 1;
    } while (data.status === "redirect" && redirects <= MAX_REDIRECTS);

    if (data.status === "redirect") throw new Error("catalog address did not settle");
    if (data.status === "error") {
      return { status: httpStatusForStoreError(data.error.code), body: toolError(data.error.code, getStoreErrorMessage(data.error.code)) };
    }
    const collections = await sources.catalog.listCollections();
    const handles = collections.map((collection) => collection.handle);
    if (data.status === "not_found") {
      return {
        status: 404,
        body: toolError("not_found", `Collection "${collectionHandle}" does not exist. Available: ${handles.join(", ") || "none"}.`),
      };
    }

    const ignored = ignoredFilters(params, data.vocabulary);
    return {
      status: 200,
      body: {
        ok: true,
        count: data.result.count,
        page: data.state.page,
        total_pages: data.totalPages,
        products: data.result.products.map((product) => productSummary(product, input.locale)),
        filters: {
          categories: data.vocabulary.categories.map((category) => category.handle),
          collections: handles,
          colors: data.vocabulary.colors,
          sizes: data.vocabulary.sizes,
        },
        ...(ignored.length > 0 ? { ignored_filters: ignored } : {}),
      },
    };
  } catch (error) {
    return readFailure("catalog", error);
  }
}
