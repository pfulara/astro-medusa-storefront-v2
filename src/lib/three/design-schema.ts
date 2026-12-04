import type { CustomizerPreset, CustomizerSpec, ZoneSwatch } from "./customizer-spec";
import { MODEL_ZONES, type HexColor, type ModelZone } from "./model-types";

/**
 * Shoe design contract (stage 09): a plain, versioned JSON object — no
 * Three.js objects. It is the customizer's source of truth; the scene only
 * visualizes it, and the cart (stage 10) will store it on the line item.
 *
 * Allowed colors come solely from the product spec
 * (`metadata.customizer` + model zones), so validation is unambiguous.
 */

export const DESIGN_VERSION = 1;

export interface SneakerDesign {
  version: typeof DESIGN_VERSION;
  productId: string;
  /** The model the design was created for (GLB URL and asset version from the manifest). */
  modelSrc: string;
  modelVersion: number;
  /** Color of each model zone (`#RRGGBB`, uppercase). */
  zones: Partial<Record<ModelZone, HexColor>>;
  /** The colorway the design matches exactly; `null` after custom changes. Does not affect `designId`. */
  presetId: string | null;
}

/** A design committed for further use (e.g. a cart line item) — with a stable identifier. */
export interface SavedSneakerDesign extends SneakerDesign {
  designId: string;
}

export const ZONE_LABELS: Record<ModelZone, string> = {
  upper: "Upper",
  sole: "Sole",
  midsole: "Midsole",
  laces: "Laces",
  tongue: "Tongue",
  logo: "Logo",
  accent: "Accents",
};

/** Zone appearance passed to the scene (render state derived from the design). */
export interface ZoneAppearance {
  color: HexColor;
  /** Color equal to the texture stored in the file — the scene shows the original texture unchanged. */
  original: boolean;
}

export type ZoneAppearances = Partial<Record<ModelZone, ZoneAppearance>>;

export type DesignParseResult =
  | { ok: true; design: SneakerDesign; filledZones: ModelZone[] }
  | { ok: false; error: string };

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;
/** `designId` is allowed (a saved design), but must match the content. */
const DESIGN_KEYS = ["version", "productId", "modelSrc", "modelVersion", "zones", "presetId", "designId"] as const;

export function normalizeHex(value: string): HexColor | null {
  if (!HEX_PATTERN.test(value)) return null;
  return `#${value.slice(1).toUpperCase()}`;
}

function isZone(value: string): value is ModelZone {
  return MODEL_ZONES.some((zone) => zone === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getZoneSwatches(spec: CustomizerSpec, zone: ModelZone): ZoneSwatch[] {
  return spec.swatches[zone] ?? [];
}

export function isAllowedZoneColor(spec: CustomizerSpec, zone: ModelZone, hex: string): boolean {
  const normalized = normalizeHex(hex);
  if (!normalized || !spec.zones.includes(zone)) return false;
  return getZoneSwatches(spec, zone).some((swatch) => swatch.hex === normalized);
}

export function getSwatchName(spec: CustomizerSpec, zone: ModelZone, hex: HexColor): string {
  return getZoneSwatches(spec, zone).find((swatch) => swatch.hex === hex)?.name ?? hex;
}

export function findPreset(spec: CustomizerSpec, presetId: string | null): CustomizerPreset | null {
  if (presetId === null) return null;
  return spec.presets.find((preset) => preset.id === presetId) ?? null;
}

export function sameZones(a: Partial<Record<ModelZone, HexColor>>, b: Partial<Record<ModelZone, HexColor>>): boolean {
  return MODEL_ZONES.every((zone) => a[zone] === b[zone]);
}

/** The colorway whose colors match exactly (first in Color option order). */
export function matchPreset(spec: CustomizerSpec, zones: Partial<Record<ModelZone, HexColor>>): string | null {
  return spec.presets.find((preset) => sameZones(preset.zones, zones))?.id ?? null;
}

/**
 * Base colors (no colorway selected): the texture color if it is
 * allowed for the zone, otherwise the first allowed color.
 */
export function baseZones(spec: CustomizerSpec): Partial<Record<ModelZone, HexColor>> {
  const zones: Partial<Record<ModelZone, HexColor>> = {};
  for (const zone of spec.zones) {
    const texture = spec.textureColors[zone];
    const color = texture && isAllowedZoneColor(spec, zone, texture) ? texture : getZoneSwatches(spec, zone)[0]?.hex;
    if (color) zones[zone] = color;
  }
  return zones;
}

/** A design from a colorway; unknown or missing → base colors. */
export function createDesign(spec: CustomizerSpec, presetId: string | null = null): SneakerDesign {
  const preset = findPreset(spec, presetId);
  const zones = preset ? { ...preset.zones } : baseZones(spec);
  return {
    version: DESIGN_VERSION,
    productId: spec.productId,
    modelSrc: spec.modelSrc,
    modelVersion: spec.modelVersion,
    zones,
    presetId: matchPreset(spec, zones),
  };
}

/**
 * Validation of a design from an untrusted source (localStorage, cart payload)
 * against the schema and the product spec. Rejects unknown fields, zones
 * outside the model and colors outside the zone lists; missing zones are filled with base colors.
 */
export function parseDesign(raw: unknown, spec: CustomizerSpec): DesignParseResult {
  if (!isRecord(raw)) return { ok: false, error: "design must be an object" };
  const unknownKey = Object.keys(raw).find((key) => !DESIGN_KEYS.some((allowed) => allowed === key));
  if (unknownKey !== undefined) return { ok: false, error: `unknown field "${unknownKey}"` };
  if (raw["version"] !== DESIGN_VERSION) return { ok: false, error: `unsupported version (expected ${DESIGN_VERSION})` };
  if (raw["productId"] !== spec.productId) return { ok: false, error: "design belongs to another product" };
  if (raw["modelSrc"] !== spec.modelSrc || raw["modelVersion"] !== spec.modelVersion) {
    return { ok: false, error: "design was made for another model version" };
  }
  const presetId = raw["presetId"];
  if (presetId !== undefined && presetId !== null && (typeof presetId !== "string" || !findPreset(spec, presetId))) {
    return { ok: false, error: "unknown preset" };
  }

  const rawZones = raw["zones"];
  if (!isRecord(rawZones)) return { ok: false, error: "zones must be an object" };
  for (const [key, value] of Object.entries(rawZones)) {
    if (!isZone(key) || !spec.zones.includes(key)) return { ok: false, error: `zone "${key}" is not available for this model` };
    if (typeof value !== "string" || !isAllowedZoneColor(spec, key, value)) {
      return { ok: false, error: `color for "${key}" is not allowed for this product` };
    }
  }

  const fallback = baseZones(spec);
  const zones: Partial<Record<ModelZone, HexColor>> = {};
  const filledZones: ModelZone[] = [];
  for (const zone of spec.zones) {
    const value = rawZones[zone];
    const hex = typeof value === "string" ? normalizeHex(value) : null;
    if (hex) {
      zones[zone] = hex;
    } else {
      const filled = fallback[zone];
      if (filled) zones[zone] = filled;
      filledZones.push(zone);
    }
  }

  const design: SneakerDesign = {
    version: DESIGN_VERSION,
    productId: spec.productId,
    modelSrc: spec.modelSrc,
    modelVersion: spec.modelVersion,
    zones,
    // The colorway is derived from the colors — the stored value must not contradict them.
    presetId: matchPreset(spec, zones),
  };
  const designId = raw["designId"];
  if (designId !== undefined && (filledZones.length > 0 || designId !== computeDesignId(design))) {
    return { ok: false, error: "designId does not match the design" };
  }
  return { ok: true, design, filledZones };
}

/** Canonical design JSON: fixed field and zone order — the same configuration yields the same text. */
export function serializeDesign(design: SneakerDesign): string {
  const zones: Partial<Record<ModelZone, HexColor>> = {};
  for (const zone of MODEL_ZONES) {
    const hex = design.zones[zone];
    if (hex) zones[zone] = hex;
  }
  return JSON.stringify({
    version: design.version,
    productId: design.productId,
    modelSrc: design.modelSrc,
    modelVersion: design.modelVersion,
    zones,
    presetId: design.presetId,
  });
}

/** Reconstructs a design from JSON with full validation. */
export function deserializeDesign(json: string, spec: CustomizerSpec): DesignParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "invalid JSON";
    return { ok: false, error: `design is not valid JSON (${reason})` };
  }
  return parseDesign(raw, spec);
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/** FNV-1a 64-bit — a fast, deterministic hash (not cryptographic; used for identification, not security). */
function fnv1a64(text: string): string {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Stable design identifier: a hash of the visual content (product, model,
 * colors). Independent of the scene, time and `presetId`, so an identical look
 * always has the same `designId` — also after a refresh and on another device.
 */
export function computeDesignId(design: SneakerDesign): string {
  const zones = MODEL_ZONES.flatMap((zone) => {
    const hex = design.zones[zone];
    return hex ? [`${zone}=${hex}`] : [];
  });
  return `dsn_${fnv1a64([`v${design.version}`, design.productId, design.modelSrc, `${design.modelVersion}`, ...zones].join("|"))}`;
}

export function saveDesign(design: SneakerDesign): SavedSneakerDesign {
  return { ...design, designId: computeDesignId(design) };
}

/** Render state: the appearance of each zone; a texture color from the file → the original texture. */
export function toZoneAppearances(design: SneakerDesign, spec: CustomizerSpec): ZoneAppearances {
  const appearances: ZoneAppearances = {};
  for (const zone of spec.zones) {
    const color = design.zones[zone];
    if (color) appearances[zone] = { color, original: spec.textureColors[zone] === color };
  }
  return appearances;
}
