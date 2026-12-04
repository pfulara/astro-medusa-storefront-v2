import {
  Box3,
  DirectionalLight,
  LoadingManager,
  Mesh,
  NeutralToneMapping,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Bounds } from "./framing";

/**
 * Scene construction and Three.js resource management. No DOM beyond the renderer's
 * canvas — page integration is done by `viewer.ts`.
 */

export function createRenderer(): WebGLRenderer {
  // Transparent background: the color comes from the container (design system token), so
  // the canvas is never black — also before the first frame.
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  // Neutral preserves product colors better than ACES (fewer hue shifts).
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  return renderer;
}

export interface SceneSetup {
  scene: Scene;
  /** The environment map belongs to the scene and is released in `disposeScene`. */
  environment: Texture;
}

/**
 * Studio lighting: `RoomEnvironment` (official Three.js addon) provides PBR
 * reflections without downloading an HDR file; a directional light adds depth to the model.
 */
export function createScene(renderer: WebGLRenderer): SceneSetup {
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04).texture;
  disposeObject(room);
  pmrem.dispose();
  scene.environment = environment;
  scene.environmentIntensity = 0.9;

  const key = new DirectionalLight(0xffffff, 1.2);
  key.position.set(1.5, 3, 2);
  scene.add(key);
  return { scene, environment };
}

export interface LoadedModel {
  root: Object3D;
  bounds: Bounds;
  meshes: number;
  triangles: number;
}

/**
 * Draco decoder from our own domain (`public/draco`, files from the `three` package,
 * the `draco-decoder.test.ts` test guards version compatibility). Not from a CDN: CSP
 * and privacy. `DRACOLoader` fetches the decoder (WASM, ~190 KB) only at the
 * first `KHR_draco_mesh_compression` primitive — models without Draco do not
 * download it.
 */
const DRACO_DECODER_PATH = "/draco/";

/**
 * Loads a GLB. `MeshoptDecoder` — models from the pipeline (stage 07) have
 * `EXT_meshopt_compression` geometry; `DRACOLoader` — remote models
 * exported with Draco (stage 16, a common Blender export).
 */
export async function loadModel(url: string, manager: LoadingManager): Promise<LoadedModel> {
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  // WASM variant (the default when WebAssembly is available); we do not serve the JS decoder version.
  const draco = new DRACOLoader(manager).setDecoderPath(DRACO_DECODER_PATH);
  loader.setDRACOLoader(draco);
  let gltf;
  try {
    gltf = await loader.loadAsync(url);
  } finally {
    // Releases the decoder workers (created only when the model had Draco).
    draco.dispose();
  }
  const root = gltf.scene;

  let meshes = 0;
  let triangles = 0;
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    meshes += 1;
    const geometry = object.geometry;
    const count = geometry.index?.count ?? geometry.getAttribute("position")?.count ?? 0;
    triangles += Math.floor(count / 3);
  });
  if (meshes === 0) {
    disposeObject(root);
    throw new Error(`Model "${url}" contains no meshes`);
  }

  // `precise`: bounding box from vertices, not from accessor box corners —
  // for models rotated by 45° (retro-wave, form-low) the latter are inflated.
  const box = new Box3().setFromObject(root, true);
  return {
    root,
    bounds: { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
    meshes,
    triangles,
  };
}

function disposeMaterial(material: Material): void {
  // Textures are material fields (map, normalMap, roughnessMap…) — dispose each one.
  for (const value of Object.values(material)) {
    if (value instanceof Texture) value.dispose();
  }
  material.dispose();
}

/** Disposes geometry, materials and textures of the whole subtree and detaches it from its parent. */
export function disposeObject(root: Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(disposeMaterial);
  });
  root.removeFromParent();
}

export function disposeScene(setup: SceneSetup): void {
  for (const child of [...setup.scene.children]) disposeObject(child);
  setup.scene.environment = null;
  setup.environment.dispose();
}
