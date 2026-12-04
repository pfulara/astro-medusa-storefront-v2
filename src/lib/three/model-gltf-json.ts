import { MODEL_ZONES, type ModelPart, type ModelZone } from "./model-types";

/**
 * Reads the JSON part of a GLB file (glTF 2.0, binary container) without Three.js —
 * on the server, for models referenced by URL in `metadata.model_3d` (stage 16).
 * From the JSON we take only node names (for automatic zone mapping)
 * and the list of required extensions (e.g. Draco, meshopt).
 *
 * Format: 12 B header (`glTF`, version 2, length), then the JSON chunk
 * (length, type `JSON`, data) — https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#glb-file-format-specification
 */

const GLB_MAGIC = 0x46546c67; // "glTF" (little endian)
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

export interface GltfNode {
  name: string | null;
  hasMesh: boolean;
  children: number[];
}

export interface GlbInfo {
  /** Length from the header (= file size). */
  length: number;
  nodes: GltfNode[];
  extensionsRequired: string[];
}

export type GlbParseResult = { ok: true; info: GlbInfo } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNodes(json: Record<string, unknown>): GltfNode[] {
  const raw = json["nodes"];
  if (!Array.isArray(raw)) return [];
  return raw.map((node): GltfNode => {
    if (!isRecord(node)) return { name: null, hasMesh: false, children: [] };
    const children = Array.isArray(node["children"])
      ? node["children"].filter((child): child is number => Number.isInteger(child))
      : [];
    return {
      name: typeof node["name"] === "string" ? node["name"] : null,
      hasMesh: Number.isInteger(node["mesh"]),
      children,
    };
  });
}

/** Validates the GLB container and reads its JSON. Does not throw — returns an error description. */
export function parseGlb(bytes: Uint8Array): GlbParseResult {
  if (bytes.byteLength < HEADER_BYTES + CHUNK_HEADER_BYTES) return { ok: false, error: "file is too small to be a GLB" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return { ok: false, error: "not a GLB file (missing glTF header)" };
  const version = view.getUint32(4, true);
  if (version !== 2) return { ok: false, error: `unsupported glTF container version ${version}` };
  const length = view.getUint32(8, true);
  if (length !== bytes.byteLength) return { ok: false, error: `header length ${length} does not match file size ${bytes.byteLength}` };

  const jsonLength = view.getUint32(HEADER_BYTES, true);
  if (view.getUint32(HEADER_BYTES + 4, true) !== CHUNK_JSON) return { ok: false, error: "first chunk is not JSON" };
  const start = HEADER_BYTES + CHUNK_HEADER_BYTES;
  if (start + jsonLength > bytes.byteLength) return { ok: false, error: "JSON chunk exceeds the file" };

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + jsonLength)));
  } catch {
    return { ok: false, error: "JSON chunk is not valid JSON" };
  }
  if (!isRecord(json)) return { ok: false, error: "JSON chunk is not an object" };
  const required = Array.isArray(json["extensionsRequired"])
    ? json["extensionsRequired"].filter((name): name is string => typeof name === "string")
    : [];
  return { ok: true, info: { length, nodes: readNodes(json), extensionsRequired: required } };
}

/**
 * Extensions the viewer (`scene.ts`: GLTFLoader + MeshoptDecoder +
 * DRACOLoader) can handle when the file marks them as required. A model
 * requiring another one (e.g. KTX2 / Basis — no KTX2Loader) would fail to
 * load anyway, so the server rejects it right away and the page shows photos.
 */
export const SUPPORTED_REQUIRED_EXTENSIONS = new Set([
  "KHR_draco_mesh_compression",
  "EXT_meshopt_compression",
  "KHR_meshopt_compression",
  "KHR_mesh_quantization",
  "KHR_texture_transform",
  "EXT_texture_webp",
  "EXT_texture_avif",
  "EXT_mesh_gpu_instancing",
  "KHR_materials_unlit",
  "KHR_materials_emissive_strength",
  "KHR_lights_punctual",
]);

/** Object name after loading by GLTFLoader (`PropertyBinding.sanitizeNodeName`). */
export function sanitizeNodeName(name: string): string {
  return name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
}

/**
 * Part naming convention (Upper, Sole, Midsole, Laces, Tongue, Logo, Accents): the node name equals the zone name or
 * starts with it followed by a separator (`Upper_L`, `sole.001`, `Laces-2`),
 * case-insensitive. Order matters: `midsole` before `sole`.
 */
const ZONE_ALIASES: readonly (readonly [string, ModelZone])[] = [
  ["midsole", "midsole"],
  ["outsole", "sole"],
  ["sole", "sole"],
  ["upper", "upper"],
  ["laces", "laces"],
  ["lace", "laces"],
  ["tongue", "tongue"],
  ["logo", "logo"],
  ["accents", "accent"],
  ["accent", "accent"],
];

export function zoneForNodeName(name: string): ModelZone | null {
  const normalized = name.trim().toLowerCase();
  for (const [alias, zone] of ZONE_ALIASES) {
    if (normalized === alias) return zone;
    if (normalized.startsWith(alias) && /^[^a-z]/.test(normalized.slice(alias.length))) return zone;
  }
  return null;
}

/**
 * Model parts from node names. A node matching a zone covers its
 * subtree, so a matching descendant of a matching node is skipped (otherwise
 * its material would be replaced twice). Duplicate names — the first
 * node (which is how `getObjectByName` binds).
 */
export function partsFromGlb(info: GlbInfo): ModelPart[] {
  const parent = new Map<number, number>();
  info.nodes.forEach((node, index) => {
    for (const child of node.children) if (!parent.has(child)) parent.set(child, index);
  });
  const zoneOf = (index: number): ModelZone | null => {
    const name = info.nodes[index]?.name;
    return name ? zoneForNodeName(name) : null;
  };
  const hasMatchingAncestor = (index: number): boolean => {
    const seen = new Set<number>();
    let current = parent.get(index);
    while (current !== undefined && !seen.has(current)) {
      if (zoneOf(current) !== null) return true;
      seen.add(current);
      current = parent.get(current);
    }
    return false;
  };

  const parts: ModelPart[] = [];
  const used = new Set<string>();
  info.nodes.forEach((node, index) => {
    const zone = zoneOf(index);
    if (zone === null || node.name === null || hasMatchingAncestor(index)) return;
    const mesh = sanitizeNodeName(node.name);
    if (mesh.length === 0 || used.has(mesh)) return;
    used.add(mesh);
    parts.push({ mesh, zone, label: node.name });
  });
  return parts;
}

/** Zone parts in the fixed `MODEL_ZONES` order. */
export function zonesOfParts(parts: readonly ModelPart[]): ModelZone[] {
  return MODEL_ZONES.filter((zone) => parts.some((part) => part.zone === zone));
}
