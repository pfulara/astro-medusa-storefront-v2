import type { CustomizerColor } from "@/lib/store/types";
import type { HexColor, ModelZone } from "@/lib/three/model-types";

/**
 * Default customizer palette (stage 16) — for a product with a 3D model
 * with recognized zones that has no own `metadata.customizer`.
 * The colors are the shared FORME colorway palette from the mocks; zones without their own
 * data inherit the palette of a related zone (midsole ← sole, tongue ← upper,
 * logo ← accent). No presets — colorways are the product's sales data.
 *
 * Changing the palette is a change to the starter code: a store that wants other colors
 * for a specific product sets `metadata.customizer` in the Medusa admin.
 */

const CHALK_WHITE: CustomizerColor = { name: "Chalk White", hex: "#F4F2EE" };
const BONE: CustomizerColor = { name: "Bone", hex: "#E3DACB" };
const GUM: CustomizerColor = { name: "Gum", hex: "#B5834F" };
const STONE_GREY: CustomizerColor = { name: "Stone Grey", hex: "#9A9A96" };
const JET_BLACK: CustomizerColor = { name: "Jet Black", hex: "#1B1B1D" };
const NAVY: CustomizerColor = { name: "Navy", hex: "#1E2A4A" };
const COBALT_BLUE: CustomizerColor = { name: "Cobalt Blue", hex: "#2E58C9" };
const CRIMSON: CustomizerColor = { name: "Crimson", hex: "#B3202D" };
const MOSS_GREEN: CustomizerColor = { name: "Moss Green", hex: "#5E7A3A" };
const EMBER_ORANGE: CustomizerColor = { name: "Ember Orange", hex: "#E0612A" };
const SUN_YELLOW: CustomizerColor = { name: "Sun Yellow", hex: "#EFC23D" };

const SOLE = [CHALK_WHITE, BONE, GUM, STONE_GREY, JET_BLACK];
const UPPER = [CHALK_WHITE, JET_BLACK, NAVY, COBALT_BLUE, CRIMSON, MOSS_GREEN];
const ACCENT = [CHALK_WHITE, JET_BLACK, CRIMSON, EMBER_ORANGE, SUN_YELLOW, COBALT_BLUE];
const LACES = [CHALK_WHITE, JET_BLACK, EMBER_ORANGE, CRIMSON, COBALT_BLUE];

export const DEFAULT_ZONE_COLORS: Readonly<Record<ModelZone, readonly CustomizerColor[]>> = {
  upper: UPPER,
  sole: SOLE,
  midsole: SOLE,
  laces: LACES,
  tongue: UPPER,
  logo: ACCENT,
  accent: ACCENT,
};

/** Name of the zone's first color: the model's original texture, no tinting. */
export const ORIGINAL_COLOR_NAME = "Original";

/**
 * Marker of the “Original” color for zones without a texture color in the
 * model configuration (remote models). It does not occur in the palette; the customizer treats
 * a zone in this color as the original (`textureColors`), so the value never
 * tints the material — it is only the swatch color in the UI.
 */
export const ORIGINAL_COLOR_HEX: HexColor = "#FFFFFF";
