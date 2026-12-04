import type { StoreSources } from "@/lib/store/contracts";
import { getStoreErrorMessage, isStoreError, toStoreError, type StoreErrorCode } from "@/lib/store/errors";
import { getStoreSources } from "@/lib/store/factory";
import { getProductHref, getProductVariantHref } from "@/lib/store/product";
import { settle, type LoadResult } from "@/lib/store/services/result";
import type { Product } from "@/lib/store/types";
import {
  findVariant,
  findVariantById,
  normalizeSelection,
  requiresVariantSelection,
  selectionFromVariant,
  type VariantSelection,
} from "@/lib/store/variant-selection";

/**
 * Loading the product page from the URL — independent of Astro, so it can be tested.
 *
 * Variant selection state in the URL:
 * - `?variant=<id>` — canonical form (shareable link); unknown
 *   ID → redirect to the address without a selection,
 * - `?option.<optionId>=<value>` — form submission without JS; a complete selection of
 *   an existing variant → redirect to `?variant=`, incomplete → render
 *   with a partial selection.
 */

export const VARIANT_PARAM = "variant";
export const OPTION_PARAM_PREFIX = "option.";
export const RELATED_PRODUCTS_LIMIT = 4;

export type ProductPageData =
  | { status: "redirect"; location: string }
  | { status: "not_found" }
  | { status: "error"; error: { code: StoreErrorCode; message: string } }
  | {
      status: "ok";
      product: Product;
      selection: VariantSelection;
      /** Other products from the product's first category; an error in this section does not block the page. */
      related: LoadResult<Product[]>;
    };

export interface LoadProductPageOptions {
  handle: string;
  url: URL;
  sources?: StoreSources;
}

function readOptionParams(params: URLSearchParams): Record<string, string> {
  const selection: Record<string, string> = {};
  for (const [name, value] of params) {
    if (name.startsWith(OPTION_PARAM_PREFIX) && value !== "") selection[name.slice(OPTION_PARAM_PREFIX.length)] = value;
  }
  return selection;
}

type SelectionOutcome = { kind: "redirect"; location: string } | { kind: "selection"; selection: VariantSelection };

function resolveSelection(product: Product, params: URLSearchParams): SelectionOutcome {
  const variantId = params.get(VARIANT_PARAM);
  if (variantId !== null) {
    const variant = findVariantById(product, variantId);
    if (!variant) return { kind: "redirect", location: getProductHref(product) };
    return { kind: "selection", selection: normalizeSelection(product, selectionFromVariant(variant)) };
  }

  const selection = normalizeSelection(product, readOptionParams(params));
  const variant = requiresVariantSelection(product) ? findVariant(product, selection) : null;
  if (variant) return { kind: "redirect", location: getProductVariantHref(product, variant.id) };
  return { kind: "selection", selection };
}

async function loadRelated(sources: StoreSources, product: Product): Promise<Product[]> {
  const category = product.categories[0];
  if (!category) return [];
  // +1 because the result may include the current product.
  const { products } = await sources.catalog.listProducts({ categoryId: category.id, limit: RELATED_PRODUCTS_LIMIT + 1 });
  return products.filter((candidate) => candidate.id !== product.id).slice(0, RELATED_PRODUCTS_LIMIT);
}

export async function loadProductPage(options: LoadProductPageOptions): Promise<ProductPageData> {
  const sources = options.sources ?? getStoreSources();

  let product: Product;
  try {
    product = await sources.catalog.getProductByHandle(options.handle);
  } catch (error) {
    if (isStoreError(error) && error.code === "not_found") return { status: "not_found" };
    const storeError = toStoreError(error);
    console.error(`[store] product page "${options.handle}" failed (${storeError.code}): ${storeError.message}`);
    return { status: "error", error: { code: storeError.code, message: getStoreErrorMessage(storeError.code) } };
  }

  const outcome = resolveSelection(product, options.url.searchParams);
  if (outcome.kind === "redirect") return { status: "redirect", location: outcome.location };

  const related = await settle(`related products for "${product.handle}"`, () => loadRelated(sources, product));
  return { status: "ok", product, selection: outcome.selection, related };
}
