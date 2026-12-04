import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapStoreApiProduct } from "@/lib/store/adapters/shared/store-api";
import { parseProductCustomizer, readProductCustomizer } from "@/lib/store/customizer";

/**
 * Product 3D metadata (`model_3d`, `customizer`) — a mapper shared by mock and Medusa.
 * Invalid values disable only the 3D view / customizer, never the product page.
 */

const customizer = {
  zoneColors: { upper: [{ name: "Night", hex: "#1b1b1d" }], sole: [{ name: "Chalk", hex: "#F4F2EE" }] },
  presets: { Black: { upper: "#1B1B1D", sole: "#F4F2EE" } },
};

function product(metadata: Record<string, unknown> | null) {
  return {
    id: "prod_meta",
    title: "Meta Runner",
    handle: "meta-runner",
    options: [],
    variants: [],
    ...(metadata ? { metadata } : {}),
  };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe("metadata.model_3d", () => {
  it.each([
    ["no metadata", null],
    ["no key", { brand: "FORME" }],
    ["null", { model_3d: null }],
    ["empty string", { model_3d: "  " }],
  ])("%s → product without a model, no warnings", (_label, metadata) => {
    const mapped = mapStoreApiProduct(product(metadata));
    expect(mapped.model3dUrl).toBeNull();
    expect(mapped.customizable).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("wrong value type → product without a model (instead of a page error) and a warning", () => {
    const mapped = mapStoreApiProduct(product({ model_3d: 123 }));
    expect(mapped.model3dUrl).toBeNull();
    expect(mapped.title).toBe("Meta Runner");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/model_3d: expected a string/));
  });
});

describe("metadata.customizer", () => {
  it("object → normalized configuration; a product with a model is customizable", () => {
    const mapped = mapStoreApiProduct(product({ model_3d: "/models/sneakers/x.glb", customizer }));
    expect(mapped.customizer?.zoneColors["upper"]).toEqual([{ name: "Night", hex: "#1B1B1D" }]);
    expect(mapped.customizable).toBe(true);
  });

  it("JSON as text (Medusa admin) works the same as an object", () => {
    const mapped = mapStoreApiProduct(product({ model_3d: "/models/sneakers/x.glb", customizer: JSON.stringify(customizer) }));
    expect(mapped.customizer).toEqual(parseProductCustomizer(customizer, "c"));
  });

  it("a customizer without a model does not make the product customizable", () => {
    expect(mapStoreApiProduct(product({ customizer })).customizable).toBe(false);
  });

  it.each([
    ["invalid JSON", "{oops", /not valid JSON/],
    ["unknown field", { ...customizer, price: 1 }, /unknown field "price"/],
    ["empty color list", { zoneColors: { upper: [] } }, /at least one color/],
    ["invalid hex", { zoneColors: { upper: [{ name: "X", hex: "red" }] } }, /#RRGGBB/],
    ["duplicate color", { zoneColors: { upper: [{ name: "A", hex: "#000000" }, { name: "B", hex: "#000000" }] } }, /more than once/],
    ["color without a name", { zoneColors: { upper: [{ hex: "#000000" }] } }, /name/],
    ["invalid zone name", { zoneColors: { "Upper Part": [{ name: "A", hex: "#000000" }] } }, /invalid zone name/],
  ])("rejects: %s → null with a warning, the product page works", (_label, value, message) => {
    const read = readProductCustomizer({ customizer: value }, "metadata");
    expect(read.customizer).toBeNull();
    expect(read.warning).toMatch(message);

    const mapped = mapStoreApiProduct(product({ model_3d: "/models/sneakers/x.glb", customizer: value }));
    expect(mapped.customizer).toBeNull();
    expect(mapped.customizable).toBe(false);
    expect(mapped.model3dUrl).toBe("/models/sneakers/x.glb");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/customizer: ignored/));
  });

  it("no colorways is allowed", () => {
    expect(parseProductCustomizer({ zoneColors: customizer.zoneColors }, "c").presets).toEqual({});
  });
});
