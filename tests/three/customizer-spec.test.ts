import { describe, expect, it } from "vitest";
import { buildCustomizerSpec } from "@/lib/three/customizer-spec";
import type { ProductCustomizer } from "@/lib/store/types";
import { DEMO_COLORS, DEMO_PRODUCT, demoCustomizer, demoModel, demoSpec } from "./fixtures";

const build = (customizer: ProductCustomizer, colorValues: readonly string[] | null = DEMO_COLORS) =>
  buildCustomizerSpec({ productId: DEMO_PRODUCT, model: demoModel, customizer, colorValues });

describe("buildCustomizerSpec", () => {
  it("combines model zones with product colors; colorways in the order of the Color option", () => {
    const spec = demoSpec();
    expect(spec.zones).toEqual(["upper", "sole", "laces"]);
    expect(spec.swatches.sole).toEqual([
      { name: "Rose Foam", hex: "#EEC9D0" },
      { name: "Night", hex: "#1B1B1D" },
    ]);
    expect(spec.presets.map((preset) => preset.id)).toEqual(["Rose", "Night"]);
    expect(spec.textureColors).toEqual(demoModel.textureColors);
    expect(JSON.parse(JSON.stringify(spec))).toEqual(spec);
  });

  it("the customizer shows only colors defined for the given zone", () => {
    const spec = demoSpec();
    expect(spec.swatches.upper?.map((swatch) => swatch.hex)).toEqual(["#E9B8C2", "#1B1B1D", "#2E58C9"]);
    expect(spec.swatches.sole?.some((swatch) => swatch.hex === "#2E58C9")).toBe(false);
  });

  it("a variant color without a colorway → warning, not an error", () => {
    const result = build(demoCustomizer(), ["Rose", "Night", "Gold"]);
    expect(result).toMatchObject({ ok: true, warnings: [expect.stringMatching(/"Gold" has no preset/)] });
  });

  it.each([
    ["zone outside the model", (c: ProductCustomizer) => ({ ...c, zoneColors: { ...c.zoneColors, midsole: [{ name: "X", hex: "#000000" }] } }), /midsole: zone is not available/],
    ["no colors for a model zone", (c: ProductCustomizer) => ({ ...c, zoneColors: { upper: c.zoneColors["upper"] ?? [], sole: c.zoneColors["sole"] ?? [] } }), /zoneColors.laces: colors are required/],
    ["colorway outside the Color option", (c: ProductCustomizer) => ({ ...c, presets: { ...c.presets, Gold: c.presets["Rose"] ?? {} } }), /presets.Gold: not a value/],
    ["colorway missing a zone color", (c: ProductCustomizer) => ({ ...c, presets: { Rose: { upper: "#E9B8C2", sole: "#EEC9D0" } } }), /missing color for zone "laces"/],
    ["colorway color outside the zone list", (c: ProductCustomizer) => ({ ...c, presets: { Rose: { upper: "#2E58C9", sole: "#2E58C9", laces: "#F4F2EE" } } }), /presets.Rose.sole: #2E58C9 is not in zoneColors.sole/],
    ["colorway with a zone outside the model", (c: ProductCustomizer) => ({ ...c, presets: { Rose: { upper: "#E9B8C2", sole: "#EEC9D0", laces: "#F4F2EE", tongue: "#F4F2EE" } } }), /zone is not available/],
  ])("rejects: %s", (_label, change, message) => {
    const result = build(change(demoCustomizer()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("colorways require the Color option; without it and without colorways the customizer works", () => {
    expect(build(demoCustomizer(), null)).toMatchObject({ ok: false, error: /require a Color option/ });
    expect(build({ ...demoCustomizer(), presets: {} }, null)).toMatchObject({ ok: true });
  });
});
