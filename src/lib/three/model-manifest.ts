import rawManifest from "@/data/models/manifest.json";
import { parseModelManifest, type ModelManifest, type SneakerModelConfig } from "./model-types";

/**
 * Access to 3D model configuration. The manifest is not mock data: it describes GLB files
 * (part mapping, presets, poster) and applies in both modes — a product
 * from Medusa points to the model with the same URL in `metadata.model_3d`.
 *
 * Validation is lazy and one-time: a data error is reported on first
 * use (and in tests), not when an unrelated page imports the module.
 */

let cached: ModelManifest | null = null;

export function getModelManifest(): ModelManifest {
  cached ??= parseModelManifest(rawManifest);
  return cached;
}

/** Model configuration for `product.model3dUrl`; `null` when the product has no model or the model has no configuration. */
export function getModelConfig(modelUrl: string | null): SneakerModelConfig | null {
  if (!modelUrl) return null;
  return getModelManifest().models.find((model) => model.src === modelUrl) ?? null;
}
