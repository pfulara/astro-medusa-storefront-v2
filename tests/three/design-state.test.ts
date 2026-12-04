import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCustomizerConfig, findColorOptionId, specFromConfig } from "@/lib/product/customizer";
import { buildDesignLineItemPayload } from "@/lib/product/design-payload";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import type { Product } from "@/lib/store/types";
import { computeDesignId, createDesign, serializeDesign } from "@/lib/three/design-schema";
import {
  applyPreset,
  clearDraft,
  draftKey,
  isSameDesign,
  loadDraft,
  saveDraft,
  setZoneColor,
  startDesign,
  type DraftStorage,
} from "@/lib/three/design-state";
import { getModelConfig } from "@/lib/three/model-manifest";
import { demoCustomizer, demoSpec } from "./fixtures";

const spec = demoSpec();

function memoryStorage(): DraftStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe("state transitions", () => {
  const start = createDesign(spec, "Rose");

  it("changing the color of each zone to an allowed color returns a new design and does not mutate the input", () => {
    const snapshot = serializeDesign(start);
    for (const zone of spec.zones) {
      const next = setZoneColor(start, spec, zone, "#1b1b1d");
      expect(next.zones[zone]).toBe("#1B1B1D");
      expect(next.presetId).toBeNull();
    }
    expect(serializeDesign(start)).toBe(snapshot);
  });

  it("a color outside the zone list or a zone outside the model is ignored", () => {
    expect(setZoneColor(start, spec, "sole", "#2E58C9")).toBe(start);
    expect(setZoneColor(start, spec, "midsole", "#1B1B1D")).toBe(start);
  });

  it("a colorway sets all zones; returning to its colors restores presetId", () => {
    const night = applyPreset(start, spec, "Night");
    expect(night.presetId).toBe("Night");
    expect(applyPreset(start, spec, "Unknown")).toBe(start);
    const changed = setZoneColor(night, spec, "laces", "#B3202D");
    expect(changed.presetId).toBeNull();
    expect(setZoneColor(changed, spec, "laces", "#1B1B1D").presetId).toBe("Night");
  });

  it("starting design = colorway of the selected variant color, without a selection — base colors", () => {
    expect(startDesign(spec, "Night").presetId).toBe("Night");
    expect(startDesign(spec, null).zones).toEqual({ upper: "#E9B8C2", sole: "#EEC9D0", laces: "#F4F2EE" });
    expect(startDesign(spec, "Gold").zones).toEqual(startDesign(spec, null).zones);
  });

  it("comparing designs ignores presetId", () => {
    expect(isSameDesign(setZoneColor(start, spec, "sole", "#1B1B1D"), start)).toBe(false);
    expect(isSameDesign({ ...start, presetId: null }, start)).toBe(true);
  });

  it("changing colors does not affect the price — the design has no price fields", () => {
    const changed = setZoneColor(start, spec, "upper", "#2E58C9");
    expect(Object.keys(changed).sort()).toEqual(["modelSrc", "modelVersion", "presetId", "productId", "version", "zones"]);
  });
});

describe("draft in localStorage", () => {
  const custom = setZoneColor(createDesign(spec, "Rose"), spec, "upper", "#2E58C9");

  it("save and restore after a “reload”", () => {
    const storage = memoryStorage();
    expect(saveDraft(storage, custom)).toBe(true);
    expect(storage.data.has(draftKey("prod_demo"))).toBe(true);
    const restored = loadDraft(storage, spec);
    expect(restored).toEqual(custom);
    expect(restored && computeDesignId(restored)).toBe(computeDesignId(custom));
  });

  it("a draft with a color removed from the product list is rejected and removed", () => {
    const storage = memoryStorage();
    saveDraft(storage, custom);
    const narrowed = demoSpec({
      ...demoCustomizer(),
      zoneColors: { ...demoCustomizer().zoneColors, upper: [{ name: "Rose", hex: "#E9B8C2" }, { name: "Night", hex: "#1B1B1D" }] },
    });
    expect(loadDraft(storage, narrowed)).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it("an invalid or outdated draft is rejected and removed", () => {
    const storage = memoryStorage();
    storage.setItem(draftKey("prod_demo"), "{not json");
    expect(loadDraft(storage, spec)).toBeNull();
    expect(storage.data.size).toBe(0);
    storage.setItem(draftKey("prod_demo"), JSON.stringify({ ...custom, modelVersion: 99 }));
    expect(loadDraft(storage, spec)).toBeNull();
    expect(storage.data.size).toBe(0);
    expect(warn).toHaveBeenCalled();
  });

  it("a blocked storage does not break operation", () => {
    const failing: DraftStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadDraft(failing, spec)).toBeNull();
    expect(saveDraft(failing, custom)).toBe(false);
    expect(() => clearDraft(failing, "prod_demo")).not.toThrow();
    expect(loadDraft(null, spec)).toBeNull();
  });
});

describe("customizer configuration (product + model)", () => {
  const catalog = createMockCatalogSource();
  const model = getModelConfig("/models/sneakers/urban-runner.glb");
  if (!model) throw new Error("urban-runner model config missing");

  it("product with model_3d and metadata.customizer → customizer; color from the variant selection", async () => {
    const urban = await catalog.getProductByHandle("urban-runner");
    expect(findColorOptionId(urban)).toBe("opt_color_urban-runner");
    const { config, warnings } = buildCustomizerConfig(urban, model, { "opt_color_urban-runner": "Grape / Teal" });
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({ productId: "prod_urban_runner", selectedColor: "Grape / Teal", colorValues: ["Grape / Teal", "Petal Pink"] });
    expect(JSON.stringify(config)).not.toMatch(/amount|price/i);
    expect(buildCustomizerConfig(urban, model, {}).config?.selectedColor).toBeNull();
  });

  it("product without model_3d → no customizer and no warnings", async () => {
    const careKit = await catalog.getProductByHandle("care-kit");
    expect(careKit.model3dUrl).toBeNull();
    expect(buildCustomizerConfig(careKit, null, {})).toEqual({ config: null, warnings: [] });
  });

  it("a model outside the manifest or an invalid / mismatched customizer → no customizer, with a warning", async () => {
    const urban = await catalog.getProductByHandle("urban-runner");
    expect(buildCustomizerConfig({ ...urban, model3dUrl: "/models/x.glb" }, null, {}).warnings[0]).toMatch(/no entry in the 3D model manifest/);
    // Invalid metadata.customizer → the mapper sets customizable: false.
    const invalidCustomizer: Product = { ...urban, customizer: null, customizable: false };
    expect(buildCustomizerConfig(invalidCustomizer, model, {})).toMatchObject({ config: null, warnings: [expect.stringMatching(/invalid/)] });
    const mismatched: Product = { ...urban, customizer: demoCustomizer() };
    expect(buildCustomizerConfig(mismatched, model, {})).toMatchObject({ config: null, warnings: [expect.stringMatching(/does not match/)] });
  });

  it("a sold-out color is marked (colorway disabled)", async () => {
    const urban = await catalog.getProductByHandle("urban-runner");
    const soldOut: Product = {
      ...urban,
      variants: urban.variants.map((variant) =>
        variant.options.some((option) => option.value === "Petal Pink") ? { ...variant, availability: "out_of_stock" } : variant,
      ),
    };
    expect(buildCustomizerConfig(soldOut, model, {}).config?.soldOutColors).toEqual(["Petal Pink"]);
  });

  it("the payload combines product, variant and design — without prices; requires a valid variant and design", async () => {
    const urban = await catalog.getProductByHandle("urban-runner");
    const { config } = buildCustomizerConfig(urban, model, {});
    const result = config ? specFromConfig(config) : null;
    if (!result?.ok) throw new Error("invalid spec");
    const variantIds = urban.variants.map((variant) => variant.id);
    const variantId = "variant_urban-runner_grape-teal_42";
    const design = createDesign(result.spec, "Grape / Teal");

    const ok = buildDesignLineItemPayload({ variantId, variantIds, design, spec: result.spec });
    expect(ok).toEqual({
      ok: true,
      payload: { productId: "prod_urban_runner", variantId, designId: computeDesignId(design), design: { ...design, designId: computeDesignId(design) } },
    });
    expect(JSON.stringify(ok)).not.toMatch(/amount|price/i);

    const input = { variantIds, design, spec: result.spec };
    expect(buildDesignLineItemPayload({ ...input, variantId: null })).toMatchObject({ ok: false, error: /select a variant/ });
    expect(buildDesignLineItemPayload({ ...input, variantId: "v_other" })).toMatchObject({ ok: false, error: /does not belong/ });
    expect(buildDesignLineItemPayload({ ...input, variantId, design: { ...design, zones: { upper: "#123456" } } })).toMatchObject({ ok: false });
  });
});
