import { DEFAULT_ZONE_COLORS, ORIGINAL_COLOR_HEX, ORIGINAL_COLOR_NAME } from "@/config/customizer-defaults";
import { computeDesignId, DESIGN_VERSION, normalizeHex, type SavedSneakerDesign } from "@/lib/three/design-schema";
import { MODEL_ZONES, type HexColor, type ModelZone } from "@/lib/three/model-types";
import type { CartLineItemDesign } from "../types";
import { isJsonObject, type JsonObject } from "../validation";

/**
 * Shoe design in cart line item `metadata` — one format for mock and Medusa.
 *
 * Medusa v2 accepts `metadata` when adding and editing a line item, but does not
 * validate it (arbitrary key–value pairs; nested objects are not merged
 * on update, so the design is stored whole, only when adding).
 * That is why on read we check the shape and that `designId` matches the content.
 */
export const DESIGN_ID_METADATA_KEY = "design_id";
export const DESIGN_METADATA_KEY = "design";

export function designToMetadata(design: SavedSneakerDesign): Record<string, unknown> {
  return {
    [DESIGN_ID_METADATA_KEY]: design.designId,
    [DESIGN_METADATA_KEY]: {
      version: design.version,
      productId: design.productId,
      modelSrc: design.modelSrc,
      modelVersion: design.modelVersion,
      zones: orderedZones(design.zones),
      presetId: design.presetId,
      designId: design.designId,
    },
  };
}

function orderedZones(zones: Partial<Record<ModelZone, HexColor>>): Partial<Record<ModelZone, HexColor>> {
  const ordered: Partial<Record<ModelZone, HexColor>> = {};
  for (const zone of MODEL_ZONES) {
    const hex = zones[zone];
    if (hex) ordered[zone] = hex;
  }
  return ordered;
}

function isZone(value: string): value is ModelZone {
  return MODEL_ZONES.some((zone) => zone === value);
}

export type LineDesignReadResult = { design: SavedSneakerDesign | null; warning: string | null };

/**
 * Structural read of a saved design (without the product spec —
 * in Medusa a line item carries no customizer data). Missing key → `null`
 * without a warning; corrupted design → `null` with a description.
 */
export function readLineDesign(metadata: JsonObject | null): LineDesignReadResult {
  const raw = metadata?.[DESIGN_METADATA_KEY];
  if (raw === undefined || raw === null || raw === "") return { design: null, warning: null };
  const invalid = (reason: string): LineDesignReadResult => ({ design: null, warning: `design metadata ignored — ${reason}` });
  if (!isJsonObject(raw)) return invalid("expected an object");

  const { version, productId, modelSrc, modelVersion, zones: rawZones, presetId, designId } = raw;
  if (version !== DESIGN_VERSION) return invalid("unsupported version");
  if (typeof productId !== "string" || typeof modelSrc !== "string") return invalid("missing product or model");
  if (typeof modelVersion !== "number" || !Number.isInteger(modelVersion)) return invalid("invalid model version");
  if (presetId !== null && presetId !== undefined && typeof presetId !== "string") return invalid("invalid preset");
  if (typeof designId !== "string") return invalid("missing designId");
  if (!isJsonObject(rawZones)) return invalid("zones must be an object");

  const zones: Partial<Record<ModelZone, HexColor>> = {};
  for (const [zone, value] of Object.entries(rawZones)) {
    const hex = typeof value === "string" ? normalizeHex(value) : null;
    if (!isZone(zone) || !hex) return invalid(`invalid zone "${zone}"`);
    zones[zone] = hex;
  }
  if (Object.keys(zones).length === 0) return invalid("no zones");

  const design: SavedSneakerDesign = {
    version: DESIGN_VERSION,
    productId,
    modelSrc,
    modelVersion,
    zones: orderedZones(zones),
    presetId: presetId ?? null,
    designId,
  };
  if (computeDesignId(design) !== designId) return invalid("designId does not match the design");
  const metadataId = metadata?.[DESIGN_ID_METADATA_KEY];
  if (metadataId !== undefined && metadataId !== designId) return invalid("design_id does not match the design");
  return { design, warning: null };
}

/** Zone color name (e.g. from the product's `metadata.customizer`); `null` when unknown. */
export type ColorNameLookup = (zone: ModelZone, hex: string) => string | null;

/**
 * Name from the default palette (stage 16): the Medusa cart only knows colors, and a design
 * with the default palette stores an "Original" marker (`ORIGINAL_COLOR_HEX`), which
 * would look like white without a name.
 */
export function defaultColorName(zone: ModelZone, hex: string): string | null {
  if (hex.toUpperCase() === ORIGINAL_COLOR_HEX) return ORIGINAL_COLOR_NAME;
  return DEFAULT_ZONE_COLORS[zone].find((color) => color.hex.toUpperCase() === hex.toUpperCase())?.name ?? null;
}

export function toLineItemDesign(design: SavedSneakerDesign, lookupName: ColorNameLookup = () => null): CartLineItemDesign {
  return {
    designId: design.designId,
    design,
    swatches: MODEL_ZONES.flatMap((zone) => {
      const hex = design.zones[zone];
      return hex ? [{ zone, hex, name: lookupName(zone, hex) ?? defaultColorName(zone, hex) }] : [];
    }),
  };
}
