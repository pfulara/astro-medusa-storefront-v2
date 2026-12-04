import { StoreError } from "./errors";
import type { CustomizerColor, ProductCustomizer } from "./types";
import { asObject, readArray, readString } from "./validation";

/**
 * Reads `metadata.customizer` — the sales part of the customizer, edited
 * in Medusa (or in mocks) without code changes.
 *
 * The value may be an object (Admin API, seed) or JSON in a string (the Medusa
 * dashboard edits metadata as plain key–value pairs). Only the data shape is
 * validated here; consistency with model zones and the Color option is checked by
 * `buildCustomizerSpec` in the 3D layer.
 */

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;
const ZONE_KEY_PATTERN = /^[a-z][a-z0-9_-]*$/;

function fail(path: string, message: string): never {
  throw new StoreError("invalid_data", `Invalid customizer at "${path}": ${message}`);
}

function readHexValue(value: unknown, path: string): string {
  if (typeof value !== "string" || !HEX_PATTERN.test(value)) fail(path, "expected a #RRGGBB color");
  return `#${value.slice(1).toUpperCase()}`;
}

function readZoneKey(key: string, path: string): string {
  if (!ZONE_KEY_PATTERN.test(key)) fail(path, `invalid zone name "${key}"`);
  return key;
}

/** Strict shape validation; throws `StoreError("invalid_data")` with the field path. */
export function parseProductCustomizer(raw: unknown, path: string): ProductCustomizer {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "invalid JSON";
      fail(path, `not valid JSON (${reason})`);
    }
  }
  const source = asObject(value, path);
  const unknownKey = Object.keys(source).find((key) => key !== "zoneColors" && key !== "presets");
  if (unknownKey !== undefined) fail(path, `unknown field "${unknownKey}"`);

  const rawZones = asObject(source["zoneColors"], `${path}.zoneColors`);
  const zoneColors: Record<string, CustomizerColor[]> = {};
  for (const key of Object.keys(rawZones)) {
    const zonePath = `${path}.zoneColors.${key}`;
    const zone = readZoneKey(key, zonePath);
    const colors = readArray(rawZones, key, `${path}.zoneColors`).map((rawColor, index): CustomizerColor => {
      const colorPath = `${zonePath}[${index}]`;
      const color = asObject(rawColor, colorPath);
      return { name: readString(color, "name", colorPath).trim(), hex: readHexValue(color["hex"], `${colorPath}.hex`) };
    });
    if (colors.length === 0) fail(zonePath, "a zone needs at least one color");
    const hexes = colors.map((color) => color.hex);
    const duplicate = hexes.find((hex, index) => hexes.indexOf(hex) !== index);
    if (duplicate) fail(zonePath, `color ${duplicate} is listed more than once`);
    zoneColors[zone] = colors;
  }
  if (Object.keys(zoneColors).length === 0) fail(`${path}.zoneColors`, "at least one zone is required");

  const rawPresets = source["presets"] === undefined ? {} : asObject(source["presets"], `${path}.presets`);
  const presets: Record<string, Record<string, string>> = {};
  for (const [name, rawPreset] of Object.entries(rawPresets)) {
    const presetPath = `${path}.presets.${name}`;
    if (name.trim().length === 0) fail(`${path}.presets`, "preset name must not be empty");
    const presetZones = asObject(rawPreset, presetPath);
    const zones: Record<string, string> = {};
    for (const [key, hex] of Object.entries(presetZones)) {
      zones[readZoneKey(key, `${presetPath}.${key}`)] = readHexValue(hex, `${presetPath}.${key}`);
    }
    presets[name] = zones;
  }
  return { zoneColors, presets };
}

export type CustomizerReadResult = { customizer: ProductCustomizer | null; warning: string | null };

/**
 * Tolerant read: missing key → `null` without a warning; invalid value →
 * `null` with a description. A customizer data error must not disable the product page.
 */
export function readProductCustomizer(metadata: Record<string, unknown> | null, path: string): CustomizerReadResult {
  const raw = metadata?.["customizer"];
  if (raw === undefined || raw === null || raw === "") return { customizer: null, warning: null };
  try {
    return { customizer: parseProductCustomizer(raw, `${path}.customizer`), warning: null };
  } catch (error) {
    return { customizer: null, warning: error instanceof Error ? error.message : String(error) };
  }
}
