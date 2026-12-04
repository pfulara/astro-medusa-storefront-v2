import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ZONE_COLORS, ORIGINAL_COLOR_HEX } from "@/config/customizer-defaults";
import { buildCustomizerConfig, specFromConfig, withDefaultPalette } from "@/lib/product/customizer";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { mapStoreApiProduct } from "@/lib/store/adapters/shared/store-api";
import { validateLineItemDesign } from "@/lib/store/cart/design-validation";
import { defaultColorName, toLineItemDesign } from "@/lib/store/cart/line-design";
import type { Product } from "@/lib/store/types";
import { createDesign, saveDesign, toZoneAppearances } from "@/lib/three/design-schema";
import { setZoneColor } from "@/lib/three/design-state";
import { remoteModelConfig } from "@/lib/three/model-config";
import { parseGlb } from "@/lib/three/model-gltf-json";
import { getModelConfig } from "@/lib/three/model-manifest";
import { parseSneakerModel, type SneakerModelConfig } from "@/lib/three/model-types";
import { versionFromSha256, type RemoteModel } from "@/lib/three/remote-model-cache";
import { conventionalShoeGlb, glbWithNodes } from "./glb-builder";

const MODEL_URL = "https://cdn.example.com/models/shoe.glb";
const catalog = createMockCatalogSource();

function remote(bytes: Uint8Array, sha256 = "a".repeat(64)): RemoteModel {
  const parsed = parseGlb(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  return { url: MODEL_URL, version: versionFromSha256(sha256), sha256, bytes: bytes.byteLength, info: parsed.info };
}

async function remoteProduct(overrides: Partial<Product> = {}): Promise<{ product: Product; model: SneakerModelConfig }> {
  const urban = await catalog.getProductByHandle("urban-runner");
  const product: Product = { ...urban, model3dUrl: MODEL_URL, customizer: null, customizable: true, ...overrides };
  return { product, model: remoteModelConfig(product, remote(conventionalShoeGlb())) };
}

describe("automatic configuration of a remote model", () => {
  it("zones from names, version from the hash, poster = thumbnail, no texture colors", async () => {
    const { product, model } = await remoteProduct();
    expect(model).toMatchObject({
      src: MODEL_URL,
      version: versionFromSha256("a".repeat(64)),
      productId: product.id,
      sourcePack: "remote",
      zones: ["upper", "sole", "midsole", "laces"],
      textureColors: {},
      poster: { src: product.thumbnail?.url },
    });
    // The configuration passes the browser validation (sneaker-customizer.ts reads it with `parseSneakerModel`).
    expect(parseSneakerModel(JSON.parse(JSON.stringify(model)), "model")).toEqual(model);
  });

  it("product without a thumbnail → empty poster (placeholder), still a valid configuration", async () => {
    const { model } = await remoteProduct({ thumbnail: null });
    expect(model.poster).toEqual({ src: "", width: 0, height: 0 });
    expect(parseSneakerModel(JSON.parse(JSON.stringify(model)), "model").poster.src).toBe("");
  });

  it("the manifest does not accept remote URLs; a local model still requires complete data", () => {
    const local = getModelConfig("/models/sneakers/urban-runner.glb");
    expect(local).not.toBeNull();
    expect(() => parseSneakerModel({ ...local, zones: [], parts: [], textureColors: {} }, "m")).toThrow(/at least one zone/);
    expect(() => parseSneakerModel({ ...local, textureColors: {} }, "m")).toThrow(/missing colors/);
  });
});

describe("default palette", () => {
  it("without metadata.customizer → customizer with the FORME palette and the “Original” color at start", async () => {
    const { product, model } = await remoteProduct();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { config, warnings } = buildCustomizerConfig(product, model, {});
    warn.mockRestore();
    expect(warnings).toEqual([]);
    expect(config?.usesDefaultPalette).toBe(true);
    const spec = config ? specFromConfig(config) : null;
    if (!spec?.ok) throw new Error("spec");

    expect(spec.spec.swatches.upper?.[0]).toEqual({ hex: ORIGINAL_COLOR_HEX, name: "Original" });
    expect(spec.spec.swatches.upper?.slice(1).map((swatch) => swatch.hex)).toEqual(DEFAULT_ZONE_COLORS.upper.map((color) => color.hex));
    expect(spec.spec.swatches.midsole?.slice(1).map((swatch) => swatch.name)).toEqual(DEFAULT_ZONE_COLORS.sole.map((color) => color.name));
    expect(spec.spec.presets).toEqual([]);

    // Start: every zone in the original texture (no tinting).
    const design = createDesign(spec.spec);
    expect(Object.values(toZoneAppearances(design, spec.spec)).every((appearance) => appearance.original)).toBe(true);
    const crimson = setZoneColor(design, spec.spec, "upper", "#B3202D");
    expect(toZoneAppearances(crimson, spec.spec).upper).toEqual({ color: "#B3202D", original: false });
  });

  it("local model with texture colors: “Original” = texture color, no duplicate in the palette", () => {
    const local = getModelConfig("/models/sneakers/urban-runner.glb");
    if (!local) throw new Error("manifest");
    const { model, customizer } = withDefaultPalette({ ...local, textureColors: { ...local.textureColors, upper: "#1B1B1D" } });
    expect(model.textureColors.upper).toBe("#1B1B1D");
    expect(customizer.zoneColors["upper"]?.[0]).toEqual({ name: "Original", hex: "#1B1B1D" });
    expect(customizer.zoneColors["upper"]?.filter((color) => color.hex === "#1B1B1D")).toHaveLength(1);
  });

  it("a custom metadata.customizer takes precedence over the palette", async () => {
    const { product, model } = await remoteProduct({
      customizer: { zoneColors: { upper: [{ name: "Red", hex: "#FF0000" }], sole: [{ name: "White", hex: "#FFFFF0" }], midsole: [{ name: "White", hex: "#FFFFF0" }], laces: [{ name: "Black", hex: "#000000" }] }, presets: {} },
    });
    const { config } = buildCustomizerConfig(product, model, {});
    expect(config?.usesDefaultPalette).toBe(false);
    expect(config?.customizer.zoneColors["upper"]).toEqual([{ name: "Red", hex: "#FF0000" }]);
  });

  it("a model without recognized zones → 3D preview without a customizer", async () => {
    const urban = await catalog.getProductByHandle("urban-runner");
    const product: Product = { ...urban, model3dUrl: MODEL_URL, customizer: null, customizable: true };
    const model = remoteModelConfig(product, remote(glbWithNodes([{ name: "tripo_part_0", mesh: 0 }])));
    expect(buildCustomizerConfig(product, model, {})).toEqual({
      config: null,
      warnings: [expect.stringMatching(/no recognised zones/)],
    });
  });

  it("a design from a remote model passes cart validation; another file version does not", async () => {
    const { product, model } = await remoteProduct();
    const { config } = buildCustomizerConfig(product, model, {});
    const spec = config ? specFromConfig(config) : null;
    if (!spec?.ok) throw new Error("spec");
    const design = saveDesign(setZoneColor(createDesign(spec.spec), spec.spec, "laces", "#E0612A"));
    const variantId = product.variants[0]?.id ?? "";
    expect(validateLineItemDesign(product, model, variantId, design)).toMatchObject({ modelSrc: MODEL_URL, designId: design.designId });

    // The Medusa cart knows only colors: names from the default palette, marker → “Original”.
    expect(toLineItemDesign(design).swatches).toEqual(
      expect.arrayContaining([
        { zone: "laces", hex: "#E0612A", name: "Ember Orange" },
        { zone: "upper", hex: ORIGINAL_COLOR_HEX, name: "Original" },
      ]),
    );
    expect(defaultColorName("upper", "#123456")).toBeNull();

    const replaced = remoteModelConfig(product, remote(conventionalShoeGlb(), "b".repeat(64)));
    expect(() => validateLineItemDesign(product, replaced, variantId, design)).toThrow(/Invalid design/);
  });
});

describe("mapper: customizable flag", () => {
  const raw = JSON.parse(readFileSync("src/data/mock/products.json", "utf8")).products[0];

  it("a model without metadata.customizer → customizable (default palette); an invalid customizer → not", () => {
    const withoutCustomizer = { ...raw, metadata: { ...raw.metadata, model_3d: MODEL_URL, customizer: undefined } };
    expect(mapStoreApiProduct(withoutCustomizer)).toMatchObject({ customizable: true, customizer: null, model3dUrl: MODEL_URL });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const invalid = { ...raw, metadata: { ...raw.metadata, customizer: "{not json" } };
    expect(mapStoreApiProduct(invalid)).toMatchObject({ customizable: false, customizer: null });
    warn.mockRestore();
  });
});
