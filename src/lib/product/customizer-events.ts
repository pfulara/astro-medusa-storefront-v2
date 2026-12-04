import type { SavedSneakerDesign } from "@/lib/three/design-schema";

/**
 * Design change event in the customizer (also the initial state after
 * initialization). The purchase panel attaches the design to the cart line item only with
 * `custom: true` — an unchanged colorway is a regular variant. With `custom: true`
 * the purchase panel switches to the “Customized” choice (customized-selection.ts).
 */
export const CUSTOMIZER_CHANGE_EVENT = "customizer:change";

export interface CustomizerChangeDetail {
  productId: string;
  /** The design deviates from the colorway of the selected variant color. */
  custom: boolean;
  /** Color of the variant whose colorway the design started from (base variant); `null` when none. */
  color: string | null;
  design: SavedSneakerDesign;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Narrow shape check; the design content is validated by the server anyway when adding to the cart. */
export function readCustomizerChange(
  event: Event,
): { productId: string; custom: boolean; color: string | null; design: unknown; designId: string } | null {
  if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return null;
  const { productId, custom, color, design } = event.detail;
  if (typeof productId !== "string" || typeof custom !== "boolean" || !isRecord(design)) return null;
  if (color !== null && typeof color !== "string") return null;
  const designId = design["designId"];
  if (typeof designId !== "string") return null;
  return { productId, custom, color, design, designId };
}
