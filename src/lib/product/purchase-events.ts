import type { VariantSelection } from "@/lib/store/variant-selection";

/**
 * Variant selection change event in the purchase panel (variant-selector.ts).
 * Lets other page modules (e.g. the customizer) react to the selection without
 * importing the panel logic and without shared, mutable state.
 */
export const PURCHASE_CHANGE_EVENT = "purchase:change";

export interface PurchaseChangeDetail {
  variantId: string | null;
  selection: VariantSelection;
  /**
   * “Customized” chosen (a custom design instead of a color): `selection` then has no
   * color option, and `variantId` points to the base variant.
   */
  customized: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Narrow shape check of `event.detail` (DOM events are not typed). */
export function readPurchaseChange(event: Event): PurchaseChangeDetail | null {
  if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return null;
  const { variantId, selection, customized } = event.detail;
  if (variantId !== null && typeof variantId !== "string") return null;
  if (!isRecord(selection) || typeof customized !== "boolean") return null;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(selection)) {
    if (typeof value === "string") values[key] = value;
  }
  return { variantId, selection: values, customized };
}

/**
 * Request to select an option value in the purchase panel (e.g. a colorway in
 * the customizer = variant color). The panel applies it with the same logic as
 * a click and responds with a `purchase:change` event.
 */
export const PURCHASE_SELECT_OPTION_EVENT = "purchase:select-option";

export interface PurchaseSelectOptionDetail {
  productId: string;
  optionId: string;
  value: string;
}

export function readPurchaseSelectOption(event: Event): PurchaseSelectOptionDetail | null {
  if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return null;
  const { productId, optionId, value } = event.detail;
  if (typeof productId !== "string" || typeof optionId !== "string" || typeof value !== "string") return null;
  return { productId, optionId, value };
}
