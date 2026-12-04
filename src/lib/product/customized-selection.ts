import {
  getOptionStates,
  isPurchasable,
  normalizeSelection,
  type OptionState,
  type SelectableProduct,
  type SelectableVariant,
  type SelectionResult,
  type VariantSelection,
} from "@/lib/store/variant-selection";

/**
 * “Customized” choice: the customizer's own design replaces the variant color.
 *
 * The cart line item always points to a real variant, and the design travels in its
 * `metadata`. With a custom design the color option stops restricting the choice:
 * the customer picks the remaining options (e.g. size).
 *
 * - Product with “Custom” variants (stage 19, `customVariants`): the cart
 *   receives the Custom variant in that size — with its price and stock.
 * - Product without them: the base variant in the color the design started from,
 *   and when that is unavailable or unknown — the first available one. The price is the price
 *   of that variant: appearance does not change it.
 */
export const CUSTOMIZED_LABEL = "Customized";

const COLOR_OPTION_TITLES = ["color", "colour"];

export function isColorOptionTitle(title: string): boolean {
  return COLOR_OPTION_TITLES.includes(title.trim().toLowerCase());
}

function variantValue(variant: SelectableVariant, optionId: string): string | null {
  return variant.options.find((option) => option.optionId === optionId)?.value ?? null;
}

/** Product without a color option — color does not affect the availability of the other options. */
function withoutOption(product: SelectableProduct, optionId: string): SelectableProduct {
  return {
    options: product.options.filter((option) => option.id !== optionId),
    variants: product.variants.map((variant) => ({
      ...variant,
      options: variant.options.filter((option) => option.optionId !== optionId),
    })),
  };
}

/** Source of the “Customized” choice: Custom variants when the product has them, otherwise regular variants. */
function customizedSource<V extends SelectableVariant>(product: SelectableProduct<V>): SelectableProduct<V> {
  const custom = product.customVariants ?? [];
  return custom.length > 0 ? { options: product.options, variants: custom } : product;
}

/**
 * Variant title with a design without split options (e.g. a line item in Medusa):
 * “Custom / EU 41” → “Customized / EU 41”; base variant title unchanged.
 */
export function customizedVariantTitle(title: string): string {
  return title.replace(/^\s*custom\b/i, CUSTOMIZED_LABEL);
}

function withoutKey(selection: VariantSelection, key: string): VariantSelection {
  return Object.fromEntries(Object.entries(selection).filter(([optionId]) => optionId !== key));
}

/**
 * Option state with a custom design: the color option with no selected value
 * (labeled “Customized”), the other options — available if an
 * available variant exists in any color.
 */
export function getCustomizedOptionStates(
  product: SelectableProduct,
  selection: VariantSelection,
  colorOptionId: string,
): OptionState[] {
  const rest = withoutKey(selection, colorOptionId);
  const reduced = getOptionStates(withoutOption(customizedSource(product), colorOptionId), rest);
  return getOptionStates(product, rest).map((state) =>
    state.optionId === colorOptionId
      ? { ...state, selectedValue: CUSTOMIZED_LABEL }
      : (reduced.find((candidate) => candidate.optionId === state.optionId) ?? state),
  );
}

/** Normalization of a choice without a color option (same rule as `normalizeSelection`). */
export function normalizeCustomizedSelection(
  product: SelectableProduct,
  selection: VariantSelection,
  colorOptionId: string,
): VariantSelection {
  return normalizeSelection(withoutOption(customizedSource(product), colorOptionId), withoutKey(selection, colorOptionId));
}

/**
 * Variant that goes into the cart with a custom design: the Custom variant in that
 * size (when the product has them), otherwise the base variant in the order: base
 * color available → any available → base color (sold out) → first.
 */
export function resolveCustomizedVariant<V extends SelectableVariant>(
  product: SelectableProduct<V>,
  selection: VariantSelection,
  colorOptionId: string,
  baseColor: string | null,
): SelectionResult<V> {
  const source = customizedSource(product);
  if (source.variants.length === 0) return { status: "no_variants" };
  const options = product.options.filter((option) => option.id !== colorOptionId);
  const missing = options.find((option) => selection[option.id] === undefined);
  if (missing) return { status: "incomplete", missing: { optionId: missing.id, title: missing.title } };

  const candidates = source.variants.filter((variant) =>
    options.every((option) => variantValue(variant, option.id) === selection[option.id]),
  );
  const isBase = (variant: V) => baseColor !== null && variantValue(variant, colorOptionId) === baseColor;
  const variant =
    candidates.find((candidate) => isBase(candidate) && isPurchasable(candidate)) ??
    candidates.find(isPurchasable) ??
    candidates.find(isBase) ??
    candidates[0];
  if (!variant) return { status: "invalid" };
  return isPurchasable(variant) ? { status: "ok", variant } : { status: "unavailable", variant };
}
