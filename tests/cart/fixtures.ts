import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { buildCustomizerConfig, specFromConfig } from "@/lib/product/customizer";
import type { Product } from "@/lib/store/types";
import { createDesign, getZoneSwatches, saveDesign, type SavedSneakerDesign } from "@/lib/three/design-schema";
import { setZoneColor } from "@/lib/three/design-state";
import type { CustomizerSpec } from "@/lib/three/customizer-spec";
import { getModelConfig } from "@/lib/three/model-manifest";

/** Variants from the mock data (products.json) — stable identifiers and stock levels. */
export const URBAN_PRODUCT_ID = "prod_urban_runner";
export const URBAN_41 = "variant_urban-runner_grape-teal_41"; // stock 8, 429 PLN
export const URBAN_45 = "variant_urban-runner_grape-teal_45"; // stock 3
/** Stage 19: Custom variant — only with a design, no stock limit, 429 + 130 PLN. */
export const URBAN_CUSTOM_41 = "variant_urban-runner_custom_41";
export const URBAN_40_SOLD_OUT = "variant_urban-runner_grape-teal_40"; // stock 0
export const CARE_KIT_PRODUCT_ID = "prod_care_kit";
export const CARE_KIT = "variant_care-kit_default"; // stock 14, 89 PLN

export async function getMockProduct(handle: string): Promise<Product> {
  return createMockCatalogSource().getProductByHandle(handle);
}

export async function urbanSpec(): Promise<CustomizerSpec> {
  const product = await getMockProduct("urban-runner");
  const { config } = buildCustomizerConfig(product, getModelConfig(product.model3dUrl), {});
  if (!config) throw new Error("urban-runner has no customizer config");
  const spec = specFromConfig(config);
  if (!spec.ok) throw new Error(spec.error);
  return spec.spec;
}

/** A design different from the colorways: first zone in the second allowed color. */
export async function customUrbanDesign(): Promise<SavedSneakerDesign> {
  const spec = await urbanSpec();
  const base = createDesign(spec, spec.presets[0]?.id ?? null);
  const zone = spec.zones[0];
  if (!zone) throw new Error("no zones");
  const other = getZoneSwatches(spec, zone).find((swatch) => swatch.hex !== base.zones[zone]);
  if (!other) throw new Error("no alternative swatch");
  return saveDesign(setZoneColor(base, spec, zone, other.hex));
}
