import { readFileSync, statSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { findLocalImage } from "@/lib/images";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { getColorValues } from "@/lib/store/product";
import type { Product } from "@/lib/store/types";
import { buildCustomizerConfig, specFromConfig } from "@/lib/product/customizer";
import { getModelManifest } from "@/lib/three/model-manifest";
import { localModelPath, localModelsAvailable } from "../local-models";
import { inspectGlb, type GlbReport } from "./glb-inspect";

/**
 * The automated part of the model quality checklist (docs/3d-assets.md).
 * The limits are a performance budget: exceeding them requires a conscious decision
 * (optimization or a budget change in the docs), not a silent merge.
 */
const BUDGET = {
  maxBytes: 5_000_000,
  maxTriangles: 250_000,
  maxTextureSize: 1024,
  /** Extensions the viewer (stage 08) must support — each new one requires a decision. */
  allowedRequiredExtensions: ["EXT_meshopt_compression", "EXT_texture_webp", "KHR_mesh_quantization"],
  /** Tolerance for “sole at y = 0” (scene units; the model is ~1 unit long). */
  groundTolerance: 0.01,
};

// Stage 13: files live in `private/` (logical `src` → `private/<src>`), outside public/.
// Without the local files the checks of the files themselves are skipped (tests/local-models.ts).
const modelFile = localModelPath;
const withFile = it.skipIf(!localModelsAvailable);
const manifest = getModelManifest();
const reports = new Map<string, GlbReport>();
let products: Product[] = [];

beforeAll(async () => {
  for (const model of manifest.models) {
    if (!localModelsAvailable) break;
    reports.set(model.src, inspectGlb(new Uint8Array(readFileSync(modelFile(model.src)))));
  }
  products = (await createMockCatalogSource().listProducts({ limit: 100 })).products;
});

const report = (src: string): GlbReport => {
  const value = reports.get(src);
  if (!value) throw new Error(`No report for ${src}`);
  return value;
};

describe.each(manifest.models.map((model) => [model.productHandle, model] as const))("model %s", (_handle, model) => {
  withFile("the file exists, is GLB 2.0, and its size matches the manifest and the budget", () => {
    expect(statSync(modelFile(model.src)).size).toBe(model.bytes);
    expect(model.bytes).toBeLessThanOrEqual(BUDGET.maxBytes);
    expect(report(model.src).version).toBe(2);
  });

  withFile("the part mapping matches the meshes in the file — no missing and no unassigned meshes", () => {
    const meshes = [...report(model.src).meshNodeNames].sort();
    expect(model.parts.map((part) => part.mesh).sort()).toEqual(meshes);
    // Each part has its own material, so zones can be colored independently.
    expect(report(model.src).materialCount).toBeGreaterThanOrEqual(model.parts.length);
  });

  withFile("no unnecessary cameras, lights, animations or skins", () => {
    const { cameraCount, lightCount, animationCount, skinCount } = report(model.src);
    expect({ cameraCount, lightCount, animationCount, skinCount }).toEqual({ cameraCount: 0, lightCount: 0, animationCount: 0, skinCount: 0 });
  });

  withFile("geometry and textures fit the budget", () => {
    const { triangleCount, textureSizes, extensionsRequired } = report(model.src);
    expect(triangleCount).toBeLessThanOrEqual(BUDGET.maxTriangles);
    for (const size of textureSizes) {
      expect(size).not.toBeNull();
      expect(Math.max(size?.width ?? Infinity, size?.height ?? Infinity)).toBeLessThanOrEqual(BUDGET.maxTextureSize);
    }
    for (const extension of extensionsRequired) expect(BUDGET.allowedRequiredExtensions).toContain(extension);
  });

  withFile("the model sits on the ground (y = 0) and is horizontally centered", () => {
    const { min, max } = report(model.src).bounds;
    expect(Math.abs(min[1])).toBeLessThanOrEqual(BUDGET.groundTolerance);
    expect(Math.abs((min[0] + max[0]) / 2)).toBeLessThanOrEqual(BUDGET.groundTolerance);
    expect(Math.abs((min[2] + max[2]) / 2)).toBeLessThanOrEqual(BUDGET.groundTolerance);
  });

  it("has a photo fallback (poster) in the project assets", () => {
    expect(findLocalImage(model.poster.src)).toMatchObject({ width: model.poster.width, height: model.poster.height });
  });

  it("points to an existing product with a customizer matching the model; colorways cover the product colors", () => {
    const product = products.find((candidate) => candidate.id === model.productId);
    if (!product) throw new Error(`Product ${model.productId} not found`);
    expect(product.handle).toBe(model.productHandle);
    expect(product.model3dUrl).toBe(model.src);
    expect(product.customizable).toBe(true);
    const { config, warnings } = buildCustomizerConfig(product, model, {});
    expect(warnings).toEqual([]);
    const spec = config ? specFromConfig(config) : null;
    if (!spec?.ok) throw new Error(`${model.src}: customizer spec is invalid`);
    expect(spec.spec.presets.map((preset) => preset.id).sort()).toEqual(getColorValues(product).sort());
  });
});

describe("catalog consistency with the manifest", () => {
  it("every product with model_3d has a model configuration", () => {
    const configured = new Set(manifest.models.map((model) => model.src));
    for (const product of products.filter((candidate) => candidate.model3dUrl !== null)) {
      expect(configured, product.handle).toContain(product.model3dUrl);
    }
  });

  it("a product without a 3D model remains a valid product", () => {
    const careKit = products.find((product) => product.handle === "care-kit");
    expect(careKit?.model3dUrl).toBeNull();
    expect(careKit?.images.length).toBeGreaterThan(0);
  });

  it("the license is explicitly described", () => {
    expect(manifest.license.status).toBe("unconfirmed");
    expect(manifest.license.usage).toMatch(/demo/i);
  });
});
