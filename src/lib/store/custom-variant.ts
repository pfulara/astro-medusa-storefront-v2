import type { ProductOption, ProductVariant } from "./types";

/**
 * "Custom" variant (stage 19): the color option value under which the store sells
 * shoes with the buyer's own design from the customizer — with its own price and stock (in Medusa
 * ordinary product variants, e.g. "Custom / EU 41"). Customizable variants are
 * not a regular color: the mapper separates them into `Product.customVariants`, so they do not
 * end up in color selection, filters, the price range or SEO data.
 */
export const CUSTOM_COLOR_VALUE = "Custom";

const COLOR_OPTION_TITLES = new Set(["color", "colour"]);

export function isColorOption(option: Pick<ProductOption, "title">): boolean {
  return COLOR_OPTION_TITLES.has(option.title.trim().toLowerCase());
}

export function isCustomColorValue(value: string): boolean {
  return value.trim().toLowerCase() === CUSTOM_COLOR_VALUE.toLowerCase();
}

/** A variant in the "Custom" color (color option recognized by title, as everywhere in the store). */
export function isCustomVariant(variant: Pick<ProductVariant, "options">): boolean {
  return variant.options.some((option) => COLOR_OPTION_TITLES.has(option.optionTitle.trim().toLowerCase()) && isCustomColorValue(option.value));
}
