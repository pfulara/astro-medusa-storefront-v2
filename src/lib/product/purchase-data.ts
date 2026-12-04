import { formatMoney, isPriceRangeSingle } from "@/lib/store/money";
import { getProductHref, isSoldOut } from "@/lib/store/product";
import type { Price, Product, ProductVariant } from "@/lib/store/types";
import type { PriceView, PurchaseData, PurchaseVariant } from "./purchase";

/**
 * Building purchase panel data on the server. Amounts are formatted only by
 * `formatMoney`; the variant price comes from normalized source data
 * (in medusa mode — from the backend), with no recalculation in the UI.
 */

export function toPriceView(price: Price, locale: string): PriceView {
  return {
    prefix: null,
    amount: formatMoney(price.amount, locale),
    original: price.originalAmount ? formatMoney(price.originalAmount, locale) : null,
  };
}

function toPurchaseVariant(variant: ProductVariant, locale: string): PurchaseVariant {
  return {
    id: variant.id,
    sku: variant.sku,
    availability: variant.availability,
    options: variant.options.map((option) => ({ optionId: option.optionId, value: option.value })),
    price: variant.price ? toPriceView(variant.price, locale) : null,
  };
}

export function buildPurchaseData(product: Product, locale: string): PurchaseData {
  const range = product.priceRange;
  return {
    productHref: getProductHref(product),
    soldOut: isSoldOut(product),
    options: product.options.map((option) => ({ id: option.id, title: option.title, values: [...option.values] })),
    variants: product.variants.map((variant) => toPurchaseVariant(variant, locale)),
    customVariants: product.customVariants.map((variant) => toPurchaseVariant(variant, locale)),
    fallbackPrice: range
      ? {
          prefix: isPriceRangeSingle(range) ? null : "From",
          amount: formatMoney(range.min, locale),
          original: null,
        }
      : null,
  };
}
