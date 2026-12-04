import type { ProductCustomizer } from "@/lib/store/types";
import { buildCustomizerSpec, type CustomizerSpec } from "@/lib/three/customizer-spec";
import { parseSneakerModel, type SneakerModelConfig } from "@/lib/three/model-types";

/** Model and sales data of a test shoe — independent of mock data. */
export const demoModel: SneakerModelConfig = parseSneakerModel(
  {
    src: "/models/sneakers/demo.glb",
    version: 2,
    productId: "prod_demo",
    productHandle: "demo",
    sourcePack: "pack",
    bytes: 1,
    poster: { src: "/images/demo.png", width: 1, height: 1 },
    appliedRotationYDegrees: 0,
    zones: ["upper", "sole", "laces"],
    parts: [
      { mesh: "m0", zone: "upper", label: "Upper" },
      { mesh: "m1", zone: "sole", label: "Sole" },
      { mesh: "m2", zone: "laces", label: "Laces" },
    ],
    textureColors: { upper: "#E9B8C2", sole: "#EEC9D0", laces: "#F4F2EE" },
  },
  "demo",
);

export function demoCustomizer(): ProductCustomizer {
  return {
    zoneColors: {
      upper: [
        { name: "Rose", hex: "#E9B8C2" },
        { name: "Night", hex: "#1B1B1D" },
        { name: "Cobalt", hex: "#2E58C9" },
      ],
      sole: [
        { name: "Rose Foam", hex: "#EEC9D0" },
        { name: "Night", hex: "#1B1B1D" },
      ],
      laces: [
        { name: "Chalk", hex: "#F4F2EE" },
        { name: "Night", hex: "#1B1B1D" },
        { name: "Crimson", hex: "#B3202D" },
      ],
    },
    presets: {
      Rose: { upper: "#E9B8C2", sole: "#EEC9D0", laces: "#F4F2EE" },
      Night: { upper: "#1B1B1D", sole: "#1B1B1D", laces: "#1B1B1D" },
    },
  };
}

export const DEMO_PRODUCT = "prod_demo";
export const DEMO_COLORS = ["Rose", "Night"];

export function demoSpec(customizer: ProductCustomizer = demoCustomizer()): CustomizerSpec {
  const result = buildCustomizerSpec({ productId: DEMO_PRODUCT, model: demoModel, customizer, colorValues: DEMO_COLORS });
  if (!result.ok) throw new Error(result.error);
  return result.spec;
}
