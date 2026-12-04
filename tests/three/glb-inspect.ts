/**
 * Minimal GLB file inspector (glTF 2.0, binary container) for
 * asset quality checks in tests. Reads only JSON and image headers —
 * it does not decode meshopt-compressed geometry (the viewer does that, stage 08).
 * Full specification validation: Khronos glTF-Validator (docs/3d-assets.md).
 */

type Json = Record<string, unknown>;

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(source: Json, key: string): Json[] {
  const value = source[key];
  return Array.isArray(value) ? value.filter(isJson) : [];
}

function numbers(source: Json, key: string): number[] | null {
  const value = source[key];
  return Array.isArray(value) && value.every((item) => typeof item === "number") ? value : null;
}

function int(source: Json, key: string): number | null {
  const value = source[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export interface GlbReport {
  version: number;
  generator: string | null;
  meshNodeNames: string[];
  materialCount: number;
  triangleCount: number;
  cameraCount: number;
  animationCount: number;
  skinCount: number;
  lightCount: number;
  extensionsUsed: string[];
  extensionsRequired: string[];
  /** Dimensions of embedded texture images; `null` when the format was not recognized. */
  textureSizes: ({ width: number; height: number } | null)[];
  textureBytes: number;
  /** Bounding box in scene space (from accessor min/max and node transforms). */
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

type Mat4 = number[];
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** Node matrix (column-major) from `matrix` or TRS. */
function nodeMatrix(node: Json): Mat4 {
  const matrix = numbers(node, "matrix");
  if (matrix?.length === 16) return matrix;
  const [tx = 0, ty = 0, tz = 0] = numbers(node, "translation") ?? [];
  const [qx = 0, qy = 0, qz = 0, qw = 1] = numbers(node, "rotation") ?? [];
  const [s0 = 1, s1 = 1, s2 = 1] = numbers(node, "scale") ?? [];
  return [
    (1 - 2 * (qy * qy + qz * qz)) * s0, 2 * (qx * qy + qz * qw) * s0, 2 * (qx * qz - qy * qw) * s0, 0,
    2 * (qx * qy - qz * qw) * s1, (1 - 2 * (qx * qx + qz * qz)) * s1, 2 * (qy * qz + qx * qw) * s1, 0,
    2 * (qx * qz + qy * qw) * s2, 2 * (qy * qz - qx * qw) * s2, (1 - 2 * (qx * qx + qy * qy)) * s2, 0,
    tx, ty, tz, 1,
  ];
}

/** Value range of a normalized integer type (KHR_mesh_quantization). */
const NORMALIZED_DIVISOR: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (bytes.length > 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") {
      const read24 = (offset: number) => (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
      return { width: read24(24) + 1, height: read24(27) + 1 };
    }
  }
  if (bytes.length > 24 && bytes[0] === 0x89 && ascii(1, 3) === "PNG") {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = bytes[offset + 1] ?? 0;
      const length = view.getUint16(offset + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      offset += 2 + length;
    }
  }
  return null;
}

export function inspectGlb(bytes: Uint8Array): GlbReport {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error("Not a GLB file");
  const version = view.getUint32(4, true);
  if (view.getUint32(8, true) !== bytes.length) throw new Error("GLB length header does not match file size");

  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error("First GLB chunk is not JSON");
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  if (!isJson(parsed)) throw new Error("GLB JSON chunk is not an object");
  const gltf = parsed;

  const binHeader = 20 + jsonLength;
  const hasBin = bytes.length >= binHeader + 8 && view.getUint32(binHeader + 4, true) === CHUNK_BIN;
  const binStart = binHeader + 8;

  const nodes = list(gltf, "nodes");
  const meshes = list(gltf, "meshes");
  const accessors = list(gltf, "accessors");
  const bufferViews = list(gltf, "bufferViews");

  let triangleCount = 0;
  for (const mesh of meshes) {
    for (const primitive of list(mesh, "primitives")) {
      const attributes = isJson(primitive["attributes"]) ? primitive["attributes"] : {};
      const indices = int(primitive, "indices");
      const position = int(attributes, "POSITION");
      const accessor = accessors[indices ?? position ?? -1];
      triangleCount += Math.floor((accessor ? (int(accessor, "count") ?? 0) : 0) / 3);
    }
  }

  // Bounding box: corners of the POSITION accessors' min/max boxes transformed by the node matrices.
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const visit = (index: number, parent: Mat4) => {
    const node = nodes[index];
    if (!node) return;
    const world = multiply(parent, nodeMatrix(node));
    const mesh = meshes[int(node, "mesh") ?? -1];
    for (const primitive of mesh ? list(mesh, "primitives") : []) {
      const attributes = isJson(primitive["attributes"]) ? primitive["attributes"] : {};
      const accessor = accessors[int(attributes, "POSITION") ?? -1];
      const lo = accessor ? numbers(accessor, "min") : null;
      const hi = accessor ? numbers(accessor, "max") : null;
      if (!accessor || !lo || !hi) continue;
      const divisor = accessor["normalized"] === true ? (NORMALIZED_DIVISOR[int(accessor, "componentType") ?? 0] ?? 1) : 1;
      for (const cx of [lo[0] ?? 0, hi[0] ?? 0]) {
        for (const cy of [lo[1] ?? 0, hi[1] ?? 0]) {
          for (const cz of [lo[2] ?? 0, hi[2] ?? 0]) {
            const [px, py, pz] = [cx / divisor, cy / divisor, cz / divisor];
            for (let axis = 0; axis < 3; axis++) {
              const value = (world[axis] ?? 0) * px + (world[4 + axis] ?? 0) * py + (world[8 + axis] ?? 0) * pz + (world[12 + axis] ?? 0);
              min[axis] = Math.min(min[axis] ?? Infinity, value);
              max[axis] = Math.max(max[axis] ?? -Infinity, value);
            }
          }
        }
      }
    }
    for (const child of numbers(node, "children") ?? []) visit(child, world);
  };
  const scenes = list(gltf, "scenes");
  const scene = scenes[int(gltf, "scene") ?? 0];
  for (const root of scene ? (numbers(scene, "nodes") ?? []) : []) visit(root, IDENTITY);

  const images = list(gltf, "images");
  let textureBytes = 0;
  const textureSizes = images.map((image) => {
    const bufferView = bufferViews[int(image, "bufferView") ?? -1];
    if (!bufferView || !hasBin) return null;
    const offset = binStart + (int(bufferView, "byteOffset") ?? 0);
    const length = int(bufferView, "byteLength") ?? 0;
    textureBytes += length;
    return imageSize(bytes.subarray(offset, offset + length));
  });

  const asset = isJson(gltf["asset"]) ? gltf["asset"] : {};
  const extensions = isJson(gltf["extensions"]) ? gltf["extensions"] : {};
  const lights = isJson(extensions["KHR_lights_punctual"]) ? list(extensions["KHR_lights_punctual"], "lights") : [];
  const strings = (key: string) => {
    const value = gltf[key];
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  };

  return {
    version,
    generator: typeof asset["generator"] === "string" ? asset["generator"] : null,
    meshNodeNames: nodes.filter((node) => int(node, "mesh") !== null).map((node) => String(node["name"] ?? "")),
    materialCount: list(gltf, "materials").length,
    triangleCount,
    cameraCount: list(gltf, "cameras").length,
    animationCount: list(gltf, "animations").length,
    skinCount: list(gltf, "skins").length,
    lightCount: lights.length,
    extensionsUsed: strings("extensionsUsed"),
    extensionsRequired: strings("extensionsRequired"),
    textureSizes,
    textureBytes,
    bounds: { min, max },
  };
}
