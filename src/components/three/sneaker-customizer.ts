import { specFromConfig, type CustomizerConfig } from "@/lib/product/customizer";
import type { CustomizerController } from "@/lib/product/customizer-controller";
import { CUSTOMIZER_CHANGE_EVENT, type CustomizerChangeDetail } from "@/lib/product/customizer-events";
import { PURCHASE_CHANGE_EVENT, PURCHASE_SELECT_OPTION_EVENT, readPurchaseChange } from "@/lib/product/purchase-events";
import { parseProductCustomizer } from "@/lib/store/customizer";
import type { CustomizerSpec } from "@/lib/three/customizer-spec";
import {
  findPreset,
  getSwatchName,
  getZoneSwatches,
  saveDesign,
  toZoneAppearances,
  ZONE_LABELS,
  type SneakerDesign,
} from "@/lib/three/design-schema";
import {
  clearDraft,
  getBrowserStorage,
  isSameDesign,
  loadDraft,
  saveDraft,
  setZoneColor,
  startDesign,
} from "@/lib/three/design-state";
import { MODEL_ZONES, parseSneakerModel, type HexColor, type ModelZone } from "@/lib/three/model-types";
import { customizeModelViewer, updateModelViewerAppearance } from "./model-viewer";

/**
 * Customizer state (SneakerCustomizer.astro). The design (`SneakerDesign`) is the
 * single source of truth: controls and the scene are rendered from it after every
 * change. The module does not import Three.js — the viewer gets the zone appearance via
 * `model-viewer.ts`, and Three.js loads only when the 3D view is mounted.
 *
 * Colorway = variant color: choosing a colorway asks the purchase panel to select
 * the color (`purchase:select-option`), and changing the color in the panel
 * (`purchase:change`) sets its colorway — also overriding custom changes.
 * A custom design switches the panel to “Customized” (the color is no longer required);
 * choosing a color in the panel after “Customized” returns to the colorway, even the same one.
 * Every design change is announced with the `customizer:change` event
 * (the purchase panel attaches the design to the cart line item).
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isZone(value: string | undefined): value is ModelZone {
  return MODEL_ZONES.some((zone) => zone === value);
}

/** Configuration from the server — validated with the same parsers as the source data. */
function readConfig(root: HTMLElement): CustomizerConfig | null {
  const source = root.querySelector<HTMLScriptElement>("script[data-customizer-config]");
  if (!source?.textContent) return null;
  try {
    const raw: unknown = JSON.parse(source.textContent);
    if (!isRecord(raw)) return null;
    const { productId, productTitle, colorOptionId, colorValues, selectedColor, soldOutColors, usesDefaultPalette } = raw;
    if (typeof productId !== "string" || typeof productTitle !== "string") return null;
    if (colorOptionId !== null && typeof colorOptionId !== "string") return null;
    if (colorValues !== null && !isStringArray(colorValues)) return null;
    if (selectedColor !== null && typeof selectedColor !== "string") return null;
    if (!isStringArray(soldOutColors)) return null;
    if (typeof usesDefaultPalette !== "boolean") return null;
    return {
      productId,
      productTitle,
      colorOptionId,
      colorValues,
      selectedColor,
      soldOutColors,
      model: parseSneakerModel(raw["model"], "customizer.model"),
      customizer: parseProductCustomizer(raw["customizer"], "customizer.customizer"),
      usesDefaultPalette,
    };
  } catch (error) {
    console.error("[customizer] configuration could not be read", error);
    return null;
  }
}

/** The customizer panel next to the model — opened the same way as by the “Customize” button. */
function showPanel(): void {
  const panel = document.querySelector<HTMLElement>("[data-customizer-panel]");
  if (panel?.hidden) document.querySelector<HTMLElement>("[data-customizer-open]:not([hidden])")?.click();
}

function initCustomizer(root: HTMLElement): CustomizerController | null {
  const config = readConfig(root);
  const spec = config ? specFromConfig(config) : null;
  const viewer = root.querySelector<HTMLElement>("[data-model-viewer]");
  // The controls are in the purchase column panel (CustomizerPanel.astro), not next to the viewer.
  const controlsId = root.dataset["controlsId"];
  const controls = controlsId ? document.getElementById(controlsId) : null;
  if (!config || !spec?.ok || !viewer || !controls) {
    console.error(`[customizer] markup or configuration is invalid${spec && !spec.ok ? ` (${spec.error})` : ""}; the customizer is disabled`);
    return null;
  }
  return startCustomizer(root, config, spec.spec, viewer, controls);
}

function startCustomizer(
  root: HTMLElement,
  config: CustomizerConfig,
  spec: CustomizerSpec,
  viewer: HTMLElement,
  controls: HTMLElement,
): CustomizerController {
  const storage = getBrowserStorage();
  let selectedColor = config.selectedColor;
  let start = startDesign(spec, selectedColor);
  let design: SneakerDesign = loadDraft(storage, spec) ?? start;
  let unavailable = new Set<ModelZone>();
  let viewerFailed = false;

  const announce = (text: string) => {
    const region = controls.querySelector<HTMLElement>("[data-customizer-announce]");
    if (region) region.textContent = text;
  };

  function render(): void {
    for (const fieldset of controls.querySelectorAll<HTMLFieldSetElement>("fieldset[data-customizer-zone]")) {
      const zone = fieldset.dataset["customizerZone"];
      if (!isZone(zone)) continue;
      const current = design.zones[zone];
      const missing = unavailable.has(zone);
      for (const input of fieldset.querySelectorAll<HTMLInputElement>("input[data-customizer-swatch]")) {
        input.checked = input.value === current;
        input.disabled = missing || viewerFailed;
      }
      const value = fieldset.querySelector<HTMLElement>("[data-zone-value]");
      if (value) value.textContent = missing ? "Unavailable" : current ? getSwatchName(spec, zone, current) : "—";
      const note = fieldset.querySelector<HTMLElement>("[data-zone-unavailable]");
      if (note) note.hidden = !missing;
    }

    // The selected colorway = the chosen variant color (not a match of the design's colors).
    for (const input of controls.querySelectorAll<HTMLInputElement>("input[data-customizer-preset]")) {
      input.checked = input.value === selectedColor;
      input.disabled = viewerFailed || (input.dataset["soldOut"] !== undefined && input.value !== selectedColor);
    }
    const activePreset = findPreset(spec, selectedColor);
    const isStart = isSameDesign(design, start);
    const presetState = controls.querySelector<HTMLElement>("[data-preset-state]");
    if (presetState) {
      presetState.textContent = selectedColor === null ? "Not selected" : isStart || !activePreset ? selectedColor : `${selectedColor} · customized`;
    }

    const reset = controls.querySelector<HTMLButtonElement>("[data-customizer-reset]");
    if (reset) reset.disabled = isStart || viewerFailed;
    const saved = controls.querySelector<HTMLElement>("[data-customizer-saved]");
    if (saved) {
      saved.textContent = viewerFailed
        ? "Customization needs the 3D view, which isn't available right now."
        : !isStart
          ? "Your design is saved on this device."
          : activePreset
            ? `Starting from the ${activePreset.id} colorway.`
            : "Choose a colorway or pick colors for each part.";
    }
    const savedDesign = saveDesign(design);
    const idLabel = controls.querySelector<HTMLElement>("[data-customizer-design-id]");
    if (idLabel) idLabel.textContent = savedDesign.designId;
    root.dataset["designId"] = savedDesign.designId;
    // State for the purchase panel (add-to-bag.ts): the design goes to the cart only when it differs from the variant's colorway.
    root.dataset["productId"] = config.productId;
    root.dataset["designCustom"] = isStart ? "false" : "true";
    root.dataset["designColor"] = selectedColor ?? "";
    root.dataset["design"] = JSON.stringify(savedDesign);
  }

  function emitChange(): void {
    const detail: CustomizerChangeDetail = {
      productId: config.productId,
      custom: !isSameDesign(design, start),
      color: selectedColor,
      design: saveDesign(design),
    };
    root.dispatchEvent(new CustomEvent(CUSTOMIZER_CHANGE_EVENT, { bubbles: true, detail }));
  }

  function commit(next: SneakerDesign, announcement: string): void {
    design = next;
    // The draft stores only the deviation from the starting design.
    if (isSameDesign(design, start)) clearDraft(storage, spec.productId);
    else saveDraft(storage, design);
    render();
    updateModelViewerAppearance(viewer);
    announce(announcement);
    emitChange();
  }

  /**
   * New variant color → its colorway becomes the design and the Reset target.
   * `force` — also the same color (dropping a custom design).
   */
  function selectColor(color: string | null, force = false): void {
    if (color === selectedColor && (!force || isSameDesign(design, start))) return;
    selectedColor = color;
    start = startDesign(spec, color);
    commit(start, color ? `${color} colorway` : "Colorway cleared");
  }

  /** Colorway = variant color: sets the design and selects the color in the purchase panel. */
  function chooseColorway(color: string, force = false): void {
    selectColor(color, force);
    if (!config.colorOptionId) return;
    document.dispatchEvent(
      new CustomEvent(PURCHASE_SELECT_OPTION_EVENT, {
        detail: { productId: config.productId, optionId: config.colorOptionId, value: color },
      }),
    );
  }

  controls.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.dataset["customizerPreset"] !== undefined) {
      chooseColorway(input.value);
      return;
    }
    if (input.dataset["customizerSwatch"] === undefined) return;
    const zone = input.closest<HTMLFieldSetElement>("fieldset[data-customizer-zone]")?.dataset["customizerZone"];
    if (!isZone(zone)) return;
    const next = setZoneColor(design, spec, zone, input.value);
    const color = next.zones[zone];
    commit(next, `${ZONE_LABELS[zone]}: ${color ? getSwatchName(spec, zone, color) : input.value}`);
  });

  controls.querySelector("[data-customizer-reset]")?.addEventListener("click", () => {
    commit(start, "Design reset to the starting colorway");
  });

  // A color change in the purchase panel = colorway selection; changing only the size does not touch the design.
  // With “Customized” the panel has no color — the design belongs to the customizer. Leaving “Customized”
  // by choosing a color (also the base color) is a deliberate abandonment of the design, not a state refresh
  // on initialization (the draft from localStorage must survive then).
  let panelCustomized = false;
  document.addEventListener(PURCHASE_CHANGE_EVENT, (event) => {
    const detail = readPurchaseChange(event);
    if (!detail || !config.colorOptionId) return;
    const leftCustomized = panelCustomized && !detail.customized;
    panelCustomized = detail.customized;
    if (detail.customized) return;
    selectColor(detail.selection[config.colorOptionId] ?? null, leftCustomized);
  });

  customizeModelViewer(viewer, {
    parts: config.model.parts,
    getAppearances: () => toZoneAppearances(design, spec),
    onReady: (info) => {
      viewerFailed = false;
      unavailable = new Set(info.unavailableZones);
      if (info.missingMeshes.length > 0) {
        console.error(`[customizer] ${spec.modelSrc}: meshes missing from the file: ${info.missingMeshes.join(", ")}`);
      }
      render();
    },
    onError: () => {
      viewerFailed = true;
      render();
    },
    onUnmount: () => {
      viewerFailed = false;
      render();
    },
  });

  render();
  emitChange();

  return {
    state: () => ({
      productId: config.productId,
      colorOptionId: config.colorOptionId,
      colorway: selectedColor,
      custom: !isSameDesign(design, start),
      design: saveDesign(design),
      colorways: spec.presets.map((preset) => ({ name: preset.id, soldOut: config.soldOutColors.includes(preset.id) })),
      zones: spec.zones.map((zone) => {
        const color = design.zones[zone];
        return {
          zone,
          color: color ? getSwatchName(spec, zone, color) : null,
          available: !unavailable.has(zone),
          colors: getZoneSwatches(spec, zone).map((swatch) => swatch.name),
        };
      }),
    }),
    apply(change) {
      if (viewerFailed) return { ok: false, message: "Customization needs the 3D view, which isn't available right now." };
      const { colorway } = change;
      if (colorway !== null) {
        if (!spec.presets.some((preset) => preset.id === colorway)) return { ok: false, message: `Unknown colorway "${colorway}".` };
        if (config.soldOutColors.includes(colorway) && colorway !== selectedColor) {
          return { ok: false, message: `The colorway "${colorway}" is sold out.` };
        }
      }
      const colors: [ModelZone, HexColor][] = [];
      for (const [zone, requested] of Object.entries(change.zones)) {
        if (!isZone(zone) || !spec.zones.includes(zone) || unavailable.has(zone)) return { ok: false, message: `This shoe has no part "${zone}".` };
        const swatch = getZoneSwatches(spec, zone).find(
          (candidate) => candidate.name.toLowerCase() === requested.toLowerCase() || candidate.hex === requested.toUpperCase(),
        );
        if (!swatch) return { ok: false, message: `The color "${requested}" is not available for "${zone}".` };
        colors.push([zone, swatch.hex]);
      }

      showPanel();
      if (colorway !== null) chooseColorway(colorway, true);
      if (colors.length > 0) {
        const next = colors.reduce((current, [zone, hex]) => setZoneColor(current, spec, zone, hex), design);
        commit(next, colors.map(([zone, hex]) => `${ZONE_LABELS[zone]}: ${getSwatchName(spec, zone, hex)}`).join(", "));
      }
      return { ok: true };
    },
  };
}

export function initSneakerCustomizers(): CustomizerController[] {
  const controllers: CustomizerController[] = [];
  for (const root of document.querySelectorAll<HTMLElement>("[data-sneaker-customizer]:not([data-customizer-ready])")) {
    root.dataset["customizerReady"] = "";
    const controller = initCustomizer(root);
    if (controller) controllers.push(controller);
  }
  return controllers;
}
