import { Color, Material, Mesh, MeshStandardMaterial, Texture, type Object3D } from "three";
import type { ZoneAppearances } from "./design-schema";
import type { ModelPart, ModelZone } from "./model-types";

/**
 * Bridge between the design (data) and the scene: binds manifest zones to the model
 * meshes and updates their color without reloading the GLB.
 *
 * Color baked into the texture (risk 1 from docs/3d-assets.md): the shader replaces
 * the `baseColorTexture` sample with luminance normalized by the texture's
 * average brightness and multiplies it by the zone color. Seams, grain and shading stay,
 * and the hue is pure. With `original: true` the zone shows the texture unchanged.
 *
 * Ownership: each zone mesh gets its own material clone (changing one
 * zone does not affect other meshes). The clone replaces the original in the scene, so
 * `disposeObject` releases it together with the textures; the original is released immediately.
 */

interface TintUniforms {
  uTint: { value: Color };
  uTintAmount: { value: number };
  uLumaScale: { value: number };
}

interface TintedMaterial {
  material: MeshStandardMaterial;
  uniforms: TintUniforms;
}

export interface ZoneBindings {
  readonly zones: ReadonlyMap<ModelZone, readonly TintedMaterial[]>;
  /** Meshes from the manifest missing in the file. */
  readonly missingMeshes: string[];
  /** Zones without any mesh in the file — unavailable in the UI. */
  readonly unavailableZones: ModelZone[];
}

const TINT_DECLARATIONS = /* glsl */ `
uniform vec3 uTint;
uniform float uTintAmount;
uniform float uLumaScale;
`;

const TINT_FRAGMENT = /* glsl */ `
#include <map_fragment>
{
  #ifdef USE_MAP
    float formeLuma = dot( sampledDiffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) * uLumaScale;
    vec3 formeTinted = uTint * clamp( formeLuma, 0.0, 1.6 );
  #else
    vec3 formeTinted = uTint;
  #endif
  diffuseColor.rgb = mix( diffuseColor.rgb, formeTinted, uTintAmount );
}
`;

const MIN_AVERAGE_LUMA = 0.04;
const SAMPLE_SIZE = 16;

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function isDrawable(image: unknown): image is CanvasImageSource {
  return (
    (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) ||
    (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) ||
    (typeof HTMLCanvasElement !== "undefined" && image instanceof HTMLCanvasElement) ||
    (typeof OffscreenCanvas !== "undefined" && image instanceof OffscreenCanvas)
  );
}

/**
 * Average (linear) luminance of the texture from a 16×16 thumbnail. Normalization
 * makes the material's dominant hue after multiplication ≈ the selected color.
 */
function averageLuminance(texture: Texture | null): number {
  if (!texture) return 1;
  const image: unknown = texture.image;
  if (!isDrawable(image)) return 1;
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return 1;
  try {
    context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const { data } = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    let sum = 0;
    for (let index = 0; index < data.length; index += 4) {
      sum +=
        0.2126 * srgbToLinear(data[index] ?? 0) +
        0.7152 * srgbToLinear(data[index + 1] ?? 0) +
        0.0722 * srgbToLinear(data[index + 2] ?? 0);
    }
    return sum / (SAMPLE_SIZE * SAMPLE_SIZE);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[customizer] texture luminance could not be measured, using 1: ${reason}`);
    return 1;
  }
}

function createTintedMaterial(source: Material): TintedMaterial | null {
  if (!(source instanceof MeshStandardMaterial)) return null;
  const material = source.clone();
  const uniforms: TintUniforms = {
    uTint: { value: new Color(1, 1, 1) },
    uTintAmount: { value: 0 },
    uLumaScale: { value: 1 / Math.max(averageLuminance(material.map), MIN_AVERAGE_LUMA) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TINT_DECLARATIONS}`)
      .replace("#include <map_fragment>", TINT_FRAGMENT);
  };
  // All tinted materials share one program variant (they differ only in uniforms).
  material.customProgramCacheKey = () => "forme-zone-tint-v1";
  // The clone shares textures with the original — we dispose only the material, not the textures.
  source.dispose();
  return { material, uniforms };
}

function meshesOf(object: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  return meshes;
}

/**
 * Binds manifest parts to meshes by node name (explicit mapping per
 * model, not guessing from the scene). Missing meshes are reported.
 */
export function bindZones(root: Object3D, parts: readonly ModelPart[]): ZoneBindings {
  const zones = new Map<ModelZone, TintedMaterial[]>();
  const missingMeshes: string[] = [];
  const zonesInParts = new Set<ModelZone>();

  for (const part of parts) {
    zonesInParts.add(part.zone);
    const node = root.getObjectByName(part.mesh);
    const meshes = node ? meshesOf(node) : [];
    if (meshes.length === 0) {
      missingMeshes.push(part.mesh);
      continue;
    }
    const bound = zones.get(part.zone) ?? [];
    const replace = (source: Material): Material => {
      const tinted = createTintedMaterial(source);
      if (!tinted) return source;
      bound.push(tinted);
      return tinted.material;
    };
    for (const mesh of meshes) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(replace) : replace(mesh.material);
    }
    zones.set(part.zone, bound);
  }

  const unavailableZones = [...zonesInParts].filter((zone) => (zones.get(zone)?.length ?? 0) === 0);
  return { zones, missingMeshes, unavailableZones };
}

/** Sets zone appearance; changes only uniforms — no recompilation and no reloading. */
export function applyZoneAppearances(bindings: ZoneBindings, appearances: ZoneAppearances): void {
  for (const [zone, materials] of bindings.zones) {
    const appearance = appearances[zone];
    for (const { uniforms } of materials) {
      if (!appearance || appearance.original) {
        uniforms.uTintAmount.value = 0;
        continue;
      }
      uniforms.uTint.value.set(appearance.color);
      uniforms.uTintAmount.value = 1;
    }
  }
}
