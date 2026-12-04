import type { ProductCustomizer } from "@/lib/store/types";
import { MODEL_ZONES, type HexColor, type ModelZone, type SneakerModelConfig } from "./model-types";

/**
 * Customizer specification: combines the asset (manifest — zones, texture
 * colors) with the product's sales data (`metadata.customizer` — allowed
 * zone colors and colorways). Pure data; computed on the server and again,
 * with the same validation, in the browser.
 *
 * A colorway (preset) corresponds to the product's Color option value: choosing a preset
 * is choosing a variant and vice versa.
 */

export interface ZoneSwatch {
  hex: HexColor;
  /** Name for people and screen readers. */
  name: string;
}

export interface CustomizerPreset {
  /** The product's Color option value. */
  id: string;
  zones: Partial<Record<ModelZone, HexColor>>;
}

export interface CustomizerSpec {
  productId: string;
  modelSrc: string;
  modelVersion: number;
  /** Model zones in the fixed `MODEL_ZONES` order. */
  zones: ModelZone[];
  /** Allowed colors for each zone (order from the product data). */
  swatches: Partial<Record<ModelZone, ZoneSwatch[]>>;
  /** Colorways in the order of the Color option values. */
  presets: CustomizerPreset[];
  /** Colors baked into the textures (manifest) — a zone in this color shows the original. */
  textureColors: Partial<Record<ModelZone, HexColor>>;
}

export interface CustomizerSpecInput {
  productId: string;
  model: SneakerModelConfig;
  customizer: ProductCustomizer;
  /** The product's Color option values; `null` when the product has no such option. */
  colorValues: readonly string[] | null;
}

export type CustomizerSpecResult =
  | { ok: true; spec: CustomizerSpec; warnings: string[] }
  | { ok: false; error: string };

function isZone(value: string): value is ModelZone {
  return MODEL_ZONES.some((zone) => zone === value);
}

function toHex(value: string): HexColor {
  return `#${value.replace(/^#/, "").toUpperCase()}`;
}

export function buildCustomizerSpec(input: CustomizerSpecInput): CustomizerSpecResult {
  const { model, customizer, colorValues } = input;
  const zones = MODEL_ZONES.filter((zone) => model.zones.includes(zone));

  for (const key of Object.keys(customizer.zoneColors)) {
    if (!isZone(key) || !model.zones.includes(key)) {
      return { ok: false, error: `zoneColors.${key}: zone is not available on model ${model.src}` };
    }
  }
  const swatches: Partial<Record<ModelZone, ZoneSwatch[]>> = {};
  for (const zone of zones) {
    const colors = customizer.zoneColors[zone];
    if (!colors || colors.length === 0) return { ok: false, error: `zoneColors.${zone}: colors are required for every model zone` };
    swatches[zone] = colors.map((color) => ({ hex: toHex(color.hex), name: color.name }));
  }

  const names = Object.keys(customizer.presets);
  if (colorValues === null && names.length > 0) {
    return { ok: false, error: "presets require a Color option on the product" };
  }
  const unknown = names.find((name) => !colorValues?.includes(name));
  if (unknown !== undefined) return { ok: false, error: `presets.${unknown}: not a value of the product's Color option` };

  const presets: CustomizerPreset[] = [];
  const warnings: string[] = [];
  for (const color of colorValues ?? []) {
    const raw = customizer.presets[color];
    if (!raw) {
      warnings.push(`color "${color}" has no preset — it can be selected, but the customizer has no colorway for it`);
      continue;
    }
    const presetZones: Partial<Record<ModelZone, HexColor>> = {};
    for (const key of Object.keys(raw)) {
      if (!isZone(key) || !model.zones.includes(key)) return { ok: false, error: `presets.${color}.${key}: zone is not available on this model` };
    }
    for (const zone of zones) {
      const value = raw[zone];
      if (value === undefined) return { ok: false, error: `presets.${color}: missing color for zone "${zone}"` };
      const hex = toHex(value);
      if (!swatches[zone]?.some((swatch) => swatch.hex === hex)) {
        return { ok: false, error: `presets.${color}.${zone}: ${hex} is not in zoneColors.${zone}` };
      }
      presetZones[zone] = hex;
    }
    presets.push({ id: color, zones: presetZones });
  }

  return {
    ok: true,
    spec: {
      productId: input.productId,
      modelSrc: model.src,
      modelVersion: model.version,
      zones,
      swatches,
      presets,
      textureColors: { ...model.textureColors },
    },
    warnings,
  };
}
