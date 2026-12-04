import type { Availability, ProductOption, ProductVariantOptionValue } from "./types";

/**
 * Product variant selection — pure domain logic, shared by the server
 * (initial state, URL validation) and the client script (interaction). The module depends
 * only on types, so it pulls no data source into the browser bundle.
 *
 * Option dependencies are hierarchical, in `product.options` order: the availability
 * of option N's values follows from the choices of options 0…N-1. This way an earlier choice
 * (e.g. color) is never blocked by a later one (size) — changing an
 * earlier option clears later choices that stopped being valid.
 */

export interface SelectableVariant {
  id: string;
  options: readonly Pick<ProductVariantOptionValue, "optionId" | "value">[];
  availability: Availability;
}

export interface SelectableProduct<V extends SelectableVariant = SelectableVariant> {
  options: readonly Pick<ProductOption, "id" | "title" | "values">[];
  variants: readonly V[];
  /** "Custom" variants (stage 19) — only for the "Customized" choice; missing / empty list → base variant. */
  customVariants?: readonly V[];
}

/** Selected values: `optionId` → value. Keys without a choice are skipped. */
export type VariantSelection = Readonly<Record<string, string>>;

export type OptionValueStatus = "available" | "sold_out" | "not_offered";

export interface OptionValueState {
  value: string;
  selected: boolean;
  status: OptionValueStatus;
}

export interface OptionState {
  optionId: string;
  title: string;
  selectedValue: string | null;
  values: OptionValueState[];
}

export type SelectionResult<V extends SelectableVariant> =
  /** An option choice is missing (the first missing one as `missing`). */
  | { status: "incomplete"; missing: { optionId: string; title: string } }
  /** The selected combination does not exist in the product data. */
  | { status: "invalid" }
  /** The variant exists but is sold out — it cannot be added to the cart. */
  | { status: "unavailable"; variant: V }
  | { status: "ok"; variant: V }
  /** The product has no variants at all (e.g. incomplete source data). */
  | { status: "no_variants" };

export function isPurchasable(variant: Pick<SelectableVariant, "availability">): boolean {
  return variant.availability !== "out_of_stock";
}

/**
 * Selection is needed only when there is more than one variant. A product with one
 * variant (e.g. Medusa's default variant with a "Default option" option) does not
 * show a selector.
 */
export function requiresVariantSelection(product: SelectableProduct): boolean {
  return product.variants.length > 1;
}

function variantValue(variant: SelectableVariant, optionId: string): string | null {
  return variant.options.find((option) => option.optionId === optionId)?.value ?? null;
}

function matchesSelection(variant: SelectableVariant, selection: VariantSelection): boolean {
  return Object.entries(selection).every(([optionId, value]) => variantValue(variant, optionId) === value);
}

/** Selection corresponding to a variant (e.g. from the `?variant=` parameter). */
export function selectionFromVariant(variant: SelectableVariant): VariantSelection {
  return Object.fromEntries(variant.options.map((option) => [option.optionId, option.value]));
}

/** Selection limited to the product options preceding `index` (hierarchical dependency). */
function precedingSelection(product: SelectableProduct, selection: VariantSelection, index: number): Record<string, string> {
  const result: Record<string, string> = {};
  for (const option of product.options.slice(0, index)) {
    const value = selection[option.id];
    if (value !== undefined) result[option.id] = value;
  }
  return result;
}

function valueStatus(product: SelectableProduct, constraint: VariantSelection): OptionValueStatus {
  const matching = product.variants.filter((variant) => matchesSelection(variant, constraint));
  if (matching.length === 0) return "not_offered";
  return matching.some(isPurchasable) ? "available" : "sold_out";
}

/** State of all options and their values for rendering the selector. */
export function getOptionStates(product: SelectableProduct, selection: VariantSelection): OptionState[] {
  return product.options.map((option, index) => {
    const preceding = precedingSelection(product, selection, index);
    const selectedValue = selection[option.id] ?? null;
    return {
      optionId: option.id,
      title: option.title,
      selectedValue,
      values: option.values.map((value) => ({
        value,
        selected: value === selectedValue,
        status: valueStatus(product, { ...preceding, [option.id]: value }),
      })),
    };
  });
}

/**
 * Selection normalization: removes unknown options and values, auto-selects
 * options with one value, and then — in option order — clears choices
 * that are unavailable given the earlier choices. Exception: a complete selection
 * of an existing but sold-out variant is preserved (e.g. a shared
 * link), so the UI can clearly show "sold out" instead of silently losing it.
 */
export function normalizeSelection<V extends SelectableVariant>(
  product: SelectableProduct<V>,
  selection: VariantSelection,
): VariantSelection {
  const known: Record<string, string> = {};
  for (const option of product.options) {
    const value = selection[option.id];
    if (value !== undefined && option.values.includes(value)) known[option.id] = value;
    else if (option.values.length === 1 && option.values[0] !== undefined) known[option.id] = option.values[0];
  }

  const exact = findVariant(product, known);
  if (exact) return known;

  const result: Record<string, string> = {};
  product.options.forEach((option, index) => {
    const value = known[option.id];
    if (value === undefined) return;
    const status = valueStatus(product, { ...precedingSelection(product, result, index), [option.id]: value });
    if (status === "available") result[option.id] = value;
  });
  return result;
}

/** Changing one option's value keeping later choices consistent. */
export function applyOptionChange<V extends SelectableVariant>(
  product: SelectableProduct<V>,
  selection: VariantSelection,
  optionId: string,
  value: string,
): VariantSelection {
  return normalizeSelection(product, { ...selection, [optionId]: value });
}

/** The variant exactly matching a complete selection; `null` when the selection is incomplete or the combination does not exist. */
export function findVariant<V extends SelectableVariant>(product: SelectableProduct<V>, selection: VariantSelection): V | null {
  if (product.variants.length === 1) return product.variants[0] ?? null;
  if (product.options.some((option) => selection[option.id] === undefined)) return null;
  return product.variants.find((variant) => matchesSelection(variant, selection)) ?? null;
}

/** Validation of the selection before adding to the cart (stage 10) and for presenting state in the UI. */
export function validateSelection<V extends SelectableVariant>(
  product: SelectableProduct<V>,
  selection: VariantSelection,
): SelectionResult<V> {
  if (product.variants.length === 0) return { status: "no_variants" };

  if (requiresVariantSelection(product)) {
    const missing = product.options.find((option) => selection[option.id] === undefined);
    if (missing) return { status: "incomplete", missing: { optionId: missing.id, title: missing.title } };
  }

  const variant = findVariant(product, selection);
  if (!variant) return { status: "invalid" };
  return isPurchasable(variant) ? { status: "ok", variant } : { status: "unavailable", variant };
}

/** The variant identified by an ID (e.g. from the URL); `null` when it does not belong to the product. */
export function findVariantById<V extends SelectableVariant>(product: SelectableProduct<V>, id: string): V | null {
  return product.variants.find((variant) => variant.id === id) ?? null;
}
