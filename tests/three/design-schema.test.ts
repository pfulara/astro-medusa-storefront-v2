import { describe, expect, it } from "vitest";
import { buildCustomizerConfig, specFromConfig } from "@/lib/product/customizer";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import {
  baseZones,
  computeDesignId,
  createDesign,
  deserializeDesign,
  getSwatchName,
  isAllowedZoneColor,
  parseDesign,
  saveDesign,
  serializeDesign,
  toZoneAppearances,
  type SneakerDesign,
} from "@/lib/three/design-schema";
import { getModelConfig, getModelManifest } from "@/lib/three/model-manifest";
import { demoCustomizer, demoSpec } from "./fixtures";

const spec = demoSpec();
const base = () => createDesign(spec, "Rose");

describe("zone colors", () => {
  it("allows only colors defined for the product zone", () => {
    expect(isAllowedZoneColor(spec, "upper", "#2e58c9")).toBe(true);
    expect(isAllowedZoneColor(spec, "sole", "#2E58C9")).toBe(false);
    expect(isAllowedZoneColor(spec, "midsole", "#1B1B1D")).toBe(false);
    expect(isAllowedZoneColor(spec, "upper", "blue")).toBe(false);
    expect(getSwatchName(spec, "laces", "#B3202D")).toBe("Crimson");
  });

  it("base colors: the texture color if allowed, otherwise the first from the list", () => {
    expect(baseZones(spec)).toEqual({ upper: "#E9B8C2", sole: "#EEC9D0", laces: "#F4F2EE" });
    const withoutTexture = demoSpec({
      ...demoCustomizer(),
      zoneColors: { ...demoCustomizer().zoneColors, upper: [{ name: "Cobalt", hex: "#2E58C9" }] },
      presets: {},
    });
    expect(baseZones(withoutTexture).upper).toBe("#2E58C9");
  });
});

describe("createDesign", () => {
  it("from a colorway; without one — base colors", () => {
    expect(createDesign(spec, "Night")).toEqual({
      version: 1,
      productId: "prod_demo",
      modelSrc: "/models/sneakers/demo.glb",
      modelVersion: 2,
      zones: { upper: "#1B1B1D", sole: "#1B1B1D", laces: "#1B1B1D" },
      presetId: "Night",
    });
    expect(createDesign(spec).zones).toEqual(baseZones(spec));
    expect(createDesign(spec, "Missing").zones).toEqual(baseZones(spec));
  });
});

describe("parseDesign", () => {
  const raw = (overrides: Record<string, unknown> = {}) => ({ ...base(), ...overrides });

  it("accepts a valid design and derives presetId from the colors", () => {
    const result = parseDesign(raw({ zones: { upper: "#2E58C9", sole: "#EEC9D0", laces: "#F4F2EE" }, presetId: "Rose" }), spec);
    expect(result).toMatchObject({ ok: true, filledZones: [] });
    if (result.ok) expect(result.design.presetId).toBeNull();
  });

  it("fills in missing zones with base colors", () => {
    const result = parseDesign(raw({ zones: { upper: "#2E58C9" } }), spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.filledZones).toEqual(["sole", "laces"]);
    expect(result.design.zones).toEqual({ upper: "#2E58C9", sole: "#EEC9D0", laces: "#F4F2EE" });
  });

  it.each([
    ["not an object", "design", /must be an object/],
    ["unknown field", raw({ price: 100 }), /unknown field "price"/],
    ["wrong version", raw({ version: 2 }), /unsupported version/],
    ["another product", raw({ productId: "prod_other" }), /another product/],
    ["another model version", raw({ modelVersion: 1 }), /another model version/],
    ["zone outside the model", raw({ zones: { midsole: "#1B1B1D" } }), /zone "midsole" is not available/],
    ["color outside the zone list", raw({ zones: { sole: "#2E58C9" } }), /not allowed for this product/],
    ["color in a wrong format", raw({ zones: { upper: "red" } }), /not allowed for this product/],
    ["unknown colorway", raw({ presetId: "Gold" }), /unknown preset/],
    ["designId does not match the content", raw({ designId: "dsn_0000000000000000" }), /designId does not match/],
  ])("rejects: %s", (_label, input, message) => {
    const result = parseDesign(input, spec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("accepts a saved design with a valid designId", () => {
    expect(parseDesign(saveDesign(base()), spec).ok).toBe(true);
  });
});

describe("serialization and designId", () => {
  const custom: SneakerDesign = { ...base(), zones: { laces: "#B3202D", upper: "#2E58C9", sole: "#1B1B1D" }, presetId: null };

  it("serialize → deserialize → render state restores the design", () => {
    const json = serializeDesign(custom);
    const restored = deserializeDesign(json, spec);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.design).toEqual({ ...custom, zones: { upper: "#2E58C9", sole: "#1B1B1D", laces: "#B3202D" } });
    expect(toZoneAppearances(restored.design, spec)).toEqual({
      upper: { color: "#2E58C9", original: false },
      sole: { color: "#1B1B1D", original: false },
      laces: { color: "#B3202D", original: false },
    });
    expect(serializeDesign(restored.design)).toBe(json);
  });

  it("serialization is canonical (independent of key order)", () => {
    const reordered: SneakerDesign = { ...custom, zones: { sole: "#1B1B1D", upper: "#2E58C9", laces: "#B3202D" } };
    expect(serializeDesign(reordered)).toBe(serializeDesign(custom));
  });

  it("invalid JSON is reported, not thrown", () => {
    expect(deserializeDesign("{oops", spec)).toMatchObject({ ok: false });
  });

  it("designId is stable and depends on the look, not on presetId", () => {
    const id = computeDesignId(custom);
    expect(id).toMatch(/^dsn_[0-9a-f]{16}$/);
    expect(computeDesignId({ ...custom, zones: { ...custom.zones } })).toBe(id);
    expect(computeDesignId({ ...custom, presetId: "Rose" })).toBe(id);
    expect(computeDesignId({ ...custom, zones: { ...custom.zones, laces: "#F4F2EE" } })).not.toBe(id);
    expect(computeDesignId({ ...custom, productId: "prod_other" })).not.toBe(id);
    expect(saveDesign(custom).designId).toBe(id);
  });

  it("zones in the file's texture color show the original texture", () => {
    expect(toZoneAppearances(base(), spec)).toEqual({
      upper: { color: "#E9B8C2", original: true },
      sole: { color: "#EEC9D0", original: true },
      laces: { color: "#F4F2EE", original: true },
    });
  });

  it("the design contains no Three.js objects — only JSON data", () => {
    expect(JSON.parse(JSON.stringify(custom))).toEqual(custom);
  });
});

describe("mock products with a model", () => {
  it("every colorway of every product passes serialization and validation", async () => {
    const catalog = createMockCatalogSource();
    for (const model of getModelManifest().models) {
      const product = await catalog.getProductByHandle(model.productHandle);
      const { config } = buildCustomizerConfig(product, model, {});
      const result = config ? specFromConfig(config) : null;
      if (!result?.ok) throw new Error(`${model.src}: invalid customizer spec`);
      for (const preset of result.spec.presets) {
        const design = createDesign(result.spec, preset.id);
        expect(Object.keys(design.zones).sort()).toEqual([...model.zones].sort());
        expect(deserializeDesign(serializeDesign(design), result.spec).ok, `${model.src} / ${preset.id}`).toBe(true);
      }
    }
  });

  it("night-shift exposes only its own zones (upper, sole)", async () => {
    const model = getModelConfig("/models/sneakers/night-shift.glb");
    if (!model) throw new Error("night-shift model missing");
    const product = await createMockCatalogSource().getProductByHandle("night-shift");
    const { config } = buildCustomizerConfig(product, model, {});
    const result = config ? specFromConfig(config) : null;
    expect(result?.ok && result.spec.zones).toEqual(["upper", "sole"]);
  });
});
