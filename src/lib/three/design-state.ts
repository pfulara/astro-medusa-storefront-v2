import type { CustomizerSpec } from "./customizer-spec";
import {
  createDesign,
  findPreset,
  isAllowedZoneColor,
  matchPreset,
  normalizeHex,
  parseDesign,
  sameZones,
  serializeDesign,
  type SneakerDesign,
} from "./design-schema";
import type { ModelZone } from "./model-types";

/**
 * Customizer state transitions — pure functions returning a new design
 * (no input mutation) and draft persistence in `localStorage`.
 *
 * The draft is a single-device convenience (restore after refresh), not a
 * durable design save — that is created with the cart line item in stage 10.
 */

export function setZoneColor(design: SneakerDesign, spec: CustomizerSpec, zone: ModelZone, hex: string): SneakerDesign {
  const color = normalizeHex(hex);
  if (!color || !isAllowedZoneColor(spec, zone, color) || design.zones[zone] === color) return design;
  const zones = { ...design.zones, [zone]: color };
  return { ...design, zones, presetId: matchPreset(spec, zones) };
}

export function applyPreset(design: SneakerDesign, spec: CustomizerSpec, presetId: string): SneakerDesign {
  if (!findPreset(spec, presetId)) return design;
  return createDesign(spec, presetId);
}

export function isSameDesign(a: SneakerDesign, b: SneakerDesign): boolean {
  return (
    a.productId === b.productId && a.modelSrc === b.modelSrc && a.modelVersion === b.modelVersion && sameZones(a.zones, b.zones)
  );
}

/**
 * Starting design (the Reset button's target): the colorway of the selected variant
 * color, or without a selection or colorway — base colors.
 */
export function startDesign(spec: CustomizerSpec, colorValue: string | null): SneakerDesign {
  return createDesign(spec, findPreset(spec, colorValue)?.id ?? null);
}

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const DRAFT_PREFIX = "forme:design-draft:";

export function draftKey(productId: string): string {
  return `${DRAFT_PREFIX}${productId}`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A draft from storage after validation; an invalid or stale one (other model, other product colors) is removed. */
export function loadDraft(storage: DraftStorage | null, spec: CustomizerSpec): SneakerDesign | null {
  if (!storage) return null;
  let json: string | null;
  try {
    json = storage.getItem(draftKey(spec.productId));
  } catch (error) {
    console.warn(`[customizer] design draft could not be read: ${describe(error)}`);
    return null;
  }
  if (json === null) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    console.warn(`[customizer] design draft is not valid JSON and was discarded: ${describe(error)}`);
    clearDraft(storage, spec.productId);
    return null;
  }
  const result = parseDesign(raw, spec);
  if (!result.ok) {
    console.warn(`[customizer] design draft was discarded: ${result.error}`);
    clearDraft(storage, spec.productId);
    return null;
  }
  return result.design;
}

export function saveDraft(storage: DraftStorage | null, design: SneakerDesign): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftKey(design.productId), serializeDesign(design));
    return true;
  } catch (error) {
    console.warn(`[customizer] design draft could not be saved: ${describe(error)}`);
    return false;
  }
}

export function clearDraft(storage: DraftStorage | null, productId: string): void {
  if (!storage) return;
  try {
    storage.removeItem(draftKey(productId));
  } catch (error) {
    console.warn(`[customizer] design draft could not be removed: ${describe(error)}`);
  }
}

/** `localStorage` or `null` when access is blocked (private mode, site policy). */
export function getBrowserStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch (error) {
    console.warn(`[customizer] localStorage is not available: ${describe(error)}`);
    return null;
  }
}
