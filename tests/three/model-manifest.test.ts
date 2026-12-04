import { describe, expect, it } from "vitest";
import { getModelConfig, getModelManifest } from "@/lib/three/model-manifest";
import { parseModelManifest, parseSneakerModel } from "@/lib/three/model-types";

function validModel(): Record<string, unknown> {
  return {
    src: "/models/sneakers/demo.glb",
    version: 1,
    productId: "prod_demo",
    productHandle: "demo",
    sourcePack: "pack-demo",
    bytes: 1000,
    poster: { src: "/images/products/demo/thumbnail.png", width: 512, height: 512 },
    appliedRotationYDegrees: 0,
    zones: ["upper", "sole"],
    parts: [
      { mesh: "part_0", zone: "upper", label: "Upper" },
      { mesh: "part_1", zone: "sole", label: "Sole" },
    ],
    textureColors: { upper: "#FFFFFF", sole: "#EEEEEE" },
  };
}

const parse = (overrides: Record<string, unknown>) => parseSneakerModel({ ...validModel(), ...overrides }, "model");

describe("parseSneakerModel", () => {
  it("accepts a valid configuration as a plain, serializable object", () => {
    const model = parse({});
    expect(model.parts).toHaveLength(2);
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("rejects an unknown zone", () => {
    expect(() => parse({ zones: ["upper", "heel"] })).toThrow(/unknown zone "heel"/);
  });

  it("rejects a part assigned to a zone outside the list and a zone without parts", () => {
    expect(() => parse({ parts: [{ mesh: "part_0", zone: "laces", label: "Laces" }] })).toThrow(/not listed in zones/);
    expect(() => parse({ parts: [{ mesh: "part_0", zone: "upper", label: "Upper" }] })).toThrow(/zone "sole" has no parts/);
  });

  it("rejects a mesh mapped twice", () => {
    const parts = [
      { mesh: "part_0", zone: "upper", label: "Upper" },
      { mesh: "part_0", zone: "sole", label: "Sole" },
    ];
    expect(() => parse({ parts })).toThrow(/mapped more than once/);
  });

  it("texture colors must cover all zones with a #RRGGBB color", () => {
    expect(() => parse({ textureColors: { upper: "#FFFFFF" } })).toThrow(/missing colors for sole/);
    expect(() => parse({ textureColors: { upper: "#FFFFFF", sole: "white" } })).toThrow(/#RRGGBB/);
    expect(() => parse({ textureColors: { upper: "#FFFFFF", sole: "#FFFFFF", laces: "#FFFFFF" } })).toThrow(/not defined for this model/);
  });

  it("the manifest contains no sales data; the file must be GLB", () => {
    expect(parse({ presets: [] })).not.toHaveProperty("presets");
    expect(() => parse({ src: "/models/demo.fbx" })).toThrow(/\.glb/);
  });

  it("src is an identifier /models/sneakers/<handle>.glb (basis of the file name in private/)", () => {
    expect(parse({ src: "/models/sneakers/demo.v2.glb" }).src).toBe("/models/sneakers/demo.v2.glb");
    for (const src of ["/models/demo.glb", "/models/sneakers/Demo.glb", "/models/sneakers/../x.glb", "/models/sneakers/a/b.glb"]) {
      expect(() => parse({ src }), src).toThrow(/expected "\/models\/sneakers\/<handle>\.glb"/);
    }
  });
});

describe("parseModelManifest / getModelConfig", () => {
  it("the project manifest is valid and contains 12 models", () => {
    expect(getModelManifest().models).toHaveLength(12);
  });

  it("rejects a duplicate model", () => {
    const raw = { version: 2, license: { status: "unconfirmed", origin: "x", usage: "demo" }, models: [validModel(), validModel()] };
    expect(() => parseModelManifest(raw)).toThrow(/listed more than once/);
  });

  it("looks up the configuration by the product's model URL; no model is null", () => {
    expect(getModelConfig("/models/sneakers/urban-runner.glb")).toMatchObject({
      productHandle: "urban-runner",
      textureColors: { sole: "#EEC9D0", upper: "#E9B8C2", accent: "#E9B8C2" },
      appliedRotationYDegrees: 180,
    });
    expect(getModelConfig(null)).toBeNull();
    expect(getModelConfig("/models/sneakers/unknown.glb")).toBeNull();
  });
});
