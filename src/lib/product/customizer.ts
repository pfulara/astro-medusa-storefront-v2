import { canOpenCustomizer } from "@/lib/store/product";
import { isColorOptionTitle } from "./customized-selection";
import type { Product, ProductCustomizer } from "@/lib/store/types";
import type { VariantSelection } from "@/lib/store/variant-selection";
import { buildCustomizerSpec, type CustomizerSpecResult } from "@/lib/three/customizer-spec";
import { isRemoteModelSrc } from "@/lib/three/model-files";
import type { HexColor, ModelZone, SneakerModelConfig } from "@/lib/three/model-types";
import { DEFAULT_ZONE_COLORS, ORIGINAL_COLOR_HEX, ORIGINAL_COLOR_NAME } from "@/config/customizer-defaults";

/**
 * Customizer input built on the server and embedded in the page.
 * It contains raw sources (model from the manifest + `metadata.customizer`), not
 * a ready specification: the browser computes it with the same function and the same
 * validation (`specFromConfig`). No prices — appearance does not affect the price.
 */
export interface CustomizerConfig {
  productId: string;
  productTitle: string;
  /** Variant option with the color; the customizer colorways are its values. */
  colorOptionId: string | null;
  colorValues: string[] | null;
  /** Color selected in the page URL (`?variant=` / form); `null` when nothing is selected. */
  selectedColor: string | null;
  /** Colors whose variants are all sold out — their colorways are locked. */
  soldOutColors: string[];
  /** Model with texture colors filled in for the default palette (when it was used). */
  model: SneakerModelConfig;
  /** The product's `metadata.customizer` or the default palette (`usesDefaultPalette`). */
  customizer: ProductCustomizer;
  usesDefaultPalette: boolean;
}

export type CustomizerConfigResult = { config: CustomizerConfig | null; warnings: string[] };

export function findColorOptionId(product: Pick<Product, "options">): string | null {
  return product.options.find((option) => isColorOptionTitle(option.title))?.id ?? null;
}

function soldOutColors(product: Product, colorOptionId: string): string[] {
  const colors = product.options.find((option) => option.id === colorOptionId)?.values ?? [];
  return colors.filter((color) => {
    const variants = product.variants.filter((variant) =>
      variant.options.some((option) => option.optionId === colorOptionId && option.value === color),
    );
    return variants.length > 0 && variants.every((variant) => variant.availability === "out_of_stock");
  });
}

export function specFromConfig(config: CustomizerConfig): CustomizerSpecResult {
  return buildCustomizerSpec({
    productId: config.productId,
    model: config.model,
    customizer: config.customizer,
    colorValues: config.colorValues,
  });
}

/**
 * Default palette for a model without the product's `metadata.customizer` (stage 16).
 * The first color of every zone is “Original” — the original texture: the texture
 * color from the manifest or an `ORIGINAL_COLOR_HEX` marker appended to
 * `textureColors` (a remote model does not know its texture colors). This way the
 * customizer starts from the model in its original colors, not a tinted one.
 */
export function withDefaultPalette(model: SneakerModelConfig): { model: SneakerModelConfig; customizer: ProductCustomizer } {
  const textureColors: Partial<Record<ModelZone, HexColor>> = { ...model.textureColors };
  const zoneColors: ProductCustomizer["zoneColors"] = {};
  for (const zone of model.zones) {
    const original = textureColors[zone] ?? ORIGINAL_COLOR_HEX;
    textureColors[zone] = original;
    zoneColors[zone] = [
      { name: ORIGINAL_COLOR_NAME, hex: original },
      ...DEFAULT_ZONE_COLORS[zone].filter((color) => color.hex.toUpperCase() !== original.toUpperCase()),
    ];
  }
  return { model: { ...model, textureColors }, customizer: { zoneColors, presets: {} } };
}

const NO_PRESET_WARNING = /has no preset/;

/**
 * Customizer for a product with a model (manifest or a remote model with
 * recognized zones) and — optionally — `metadata.customizer` consistent with the
 * model zones and the Color option. Without `metadata.customizer` the default
 * palette applies; an invalid `metadata.customizer` disables the customizer (`customizable:
 * false` in the mapper). Otherwise `config: null` (the page shows a 3D
 * preview or just the gallery), and warnings describe the reason — a data error does not
 * disable the product page.
 */
export function buildCustomizerConfig(
  product: Product,
  model: SneakerModelConfig | null,
  selection: VariantSelection,
): CustomizerConfigResult {
  const warnings: string[] = [];
  if (product.model3dUrl !== null && !model) {
    warnings.push(
      isRemoteModelSrc(product.model3dUrl)
        ? `model "${product.model3dUrl}" could not be loaded — showing photos only`
        : `model "${product.model3dUrl}" has no entry in the 3D model manifest — showing photos only`,
    );
  }
  if (!model) return { config: null, warnings };
  if (!canOpenCustomizer(product)) {
    warnings.push("metadata.customizer is invalid — showing the 3D preview without the customizer");
    return { config: null, warnings };
  }
  if (model.zones.length === 0) {
    warnings.push("the model has no recognised zones (Upper, Sole, Laces, …) — showing the 3D preview without the customizer");
    return { config: null, warnings };
  }

  const resolved = product.customizer ? { model, customizer: product.customizer } : withDefaultPalette(model);
  const colorOptionId = findColorOptionId(product);
  const colorValues = colorOptionId ? [...(product.options.find((option) => option.id === colorOptionId)?.values ?? [])] : null;
  const config: CustomizerConfig = {
    productId: product.id,
    productTitle: product.title,
    colorOptionId,
    colorValues,
    selectedColor: colorOptionId ? (selection[colorOptionId] ?? null) : null,
    soldOutColors: colorOptionId ? soldOutColors(product, colorOptionId) : [],
    model: resolved.model,
    customizer: resolved.customizer,
    usesDefaultPalette: product.customizer === null,
  };
  const spec = specFromConfig(config);
  if (!spec.ok) {
    warnings.push(`metadata.customizer does not match the product or model (${spec.error}) — showing the 3D preview without the customizer`);
    return { config: null, warnings };
  }
  // The default palette intentionally has no colorways — a missing preset for the variant color is not a data error.
  warnings.push(...(config.usesDefaultPalette ? spec.warnings.filter((warning) => !NO_PRESET_WARNING.test(warning)) : spec.warnings));
  return { config, warnings };
}
