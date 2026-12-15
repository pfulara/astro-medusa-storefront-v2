import type { SavedSneakerDesign } from "@/lib/three/design-schema";
import type { ModelZone } from "@/lib/three/model-types";

/** Customizer operations for other modules (WebMCP tools) — the same rules as the controls on the page. */

export interface CustomizerState {
  productId: string;
  /** Color option of the product (colorways); `null` when the product has none. */
  colorOptionId: string | null;
  /** The variant color the design starts from. */
  colorway: string | null;
  /** The design differs from the colorway — only then does it go to the cart as a custom design. */
  custom: boolean;
  design: SavedSneakerDesign;
  colorways: { name: string; soldOut: boolean }[];
  zones: { zone: ModelZone; color: string | null; available: boolean; colors: string[] }[];
}

export interface CustomizerChange {
  colorway: string | null;
  /** Zone → color name or `#RRGGBB`. */
  zones: Record<string, string>;
}

export interface CustomizerController {
  state(): CustomizerState;
  /** All changes or none; the customer sees the customizer with the new look. */
  apply(change: CustomizerChange): { ok: true } | { ok: false; message: string };
}
