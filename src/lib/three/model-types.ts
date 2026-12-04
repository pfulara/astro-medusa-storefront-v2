import { StoreError } from "@/lib/store/errors";
import { isRemoteModelSrc, MODEL_SRC_PREFIX, modelFileFromSrc } from "./model-files";
import {
  asObject,
  readArray,
  readInteger,
  readOptionalString,
  readString,
  readStringArray,
  type JsonObject,
} from "@/lib/store/validation";

/**
 * 3D model configuration contract (stage 07). Pure data — no dependency on
 * Three.js — used by the viewer (stage 08) and the customizer (stage 09).
 *
 * A model is identified by its file URL (`src`), the same one the product
 * provides in `metadata.model_3d`. This way the catalog does not depend on 3D code, and a
 * product without a model (or with a model without configuration) remains valid.
 */

/** Logical customizable zones. Mapping meshes to zones is per model. */
export const MODEL_ZONES = ["upper", "sole", "midsole", "laces", "tongue", "logo", "accent"] as const;
export type ModelZone = (typeof MODEL_ZONES)[number];

/** Color in `#RRGGBB` format (no alpha channel). */
export type HexColor = `#${string}`;

export interface ModelPart {
  /** Name of the node with the mesh in the GLB file. */
  mesh: string;
  zone: ModelZone;
  /** Human-readable part description (documentation, debug); not UI text. */
  label: string;
}

export interface ModelPoster {
  /**
   * Image URL (`/images/...` → `src/assets/images`), fallback and viewer poster.
   * Remote model: the product thumbnail; empty when the product has none.
   */
  src: string;
  /** Image dimensions; `0` = unknown (remote model) — read at render time. */
  width: number;
  height: number;
}

export interface SneakerModelConfig {
  /**
   * Model identifier = the product's `metadata.model_3d`: a local key
   * (`/models/sneakers/<file>.glb`, manifest) or a remote URL (`https://…`,
   * automatic configuration, stage 16).
   */
  src: string;
  /**
   * Asset version. Local: model change = new file name and higher version;
   * remote: a number derived from the file content hash.
   */
  version: number;
  productId: string;
  productHandle: string;
  sourcePack: string;
  bytes: number;
  poster: ModelPoster;
  /**
   * Rotation around the Y axis already baked into the file's root node (informational).
   * The viewer must not apply it again.
   */
  appliedRotationYDegrees: number;
  zones: ModelZone[];
  parts: ModelPart[];
  /**
   * Colors baked into the file's textures (one per zone). A zone in this
   * color shows the original texture. Colorways and allowed colors are
   * product sales data (`metadata.customizer`), not asset data.
   */
  textureColors: Partial<Record<ModelZone, HexColor>>;
}

export interface ModelLicense {
  status: "confirmed" | "unconfirmed";
  origin: string;
  usage: string;
}

export interface ModelManifest {
  version: number;
  license: ModelLicense;
  models: SneakerModelConfig[];
}

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

function fail(path: string, message: string): never {
  throw new StoreError("invalid_data", `Invalid model manifest at "${path}": ${message}`);
}

function isZone(value: string): value is ModelZone {
  return MODEL_ZONES.some((zone) => zone === value);
}

function isHex(value: string): value is HexColor {
  return HEX_PATTERN.test(value);
}

function readZone(value: string, path: string): ModelZone {
  if (!isZone(value)) fail(path, `unknown zone "${value}" (expected one of ${MODEL_ZONES.join(", ")})`);
  return value;
}

function readHex(source: JsonObject, key: string, path: string): HexColor {
  const value = readString(source, key, path);
  if (!isHex(value)) fail(`${path}.${key}`, `expected #RRGGBB, got "${value}"`);
  return value;
}

function readPositiveInteger(source: JsonObject, key: string, path: string): number {
  const value = readInteger(source, key, path);
  if (value <= 0) fail(`${path}.${key}`, "expected a positive integer");
  return value;
}

function readNonNegativeInteger(source: JsonObject, key: string, path: string): number {
  const value = readInteger(source, key, path);
  if (value < 0) fail(`${path}.${key}`, "expected a non-negative integer");
  return value;
}

function parseTextureColors(
  raw: unknown,
  zones: readonly ModelZone[],
  path: string,
  requireAll: boolean,
): Partial<Record<ModelZone, HexColor>> {
  const source = asObject(raw, path);
  const colors: Partial<Record<ModelZone, HexColor>> = {};
  for (const key of Object.keys(source)) {
    const zone = readZone(key, path);
    if (!zones.includes(zone)) fail(`${path}.${key}`, "zone is not defined for this model");
    colors[zone] = readHex(source, key, path);
  }
  const missing = zones.filter((zone) => colors[zone] === undefined);
  if (requireAll && missing.length > 0) fail(path, `missing colors for ${missing.join(", ")}`);
  return colors;
}

/**
 * Model configuration validation. A local model (manifest, stage 07 pipeline)
 * must be complete: zones, texture colors of all zones, poster
 * dimensions. The automatic configuration of a remote model (stage 16) may lack
 * zones (preview without customizer), texture colors and poster dimensions.
 */
export function parseSneakerModel(raw: unknown, path: string): SneakerModelConfig {
  const model = asObject(raw, path);
  const src = readString(model, "src", path);
  const remote = isRemoteModelSrc(src);
  if (!remote) {
    if (!src.toLowerCase().endsWith(".glb")) fail(`${path}.src`, "expected a .glb file");
    if (modelFileFromSrc(src) === null) {
      fail(`${path}.src`, `expected "${MODEL_SRC_PREFIX}<handle>.glb" (lowercase handle, optional .v<n>) or an https:// URL`);
    }
  }
  const zones = readStringArray(model, "zones", path).map((zone, index) => readZone(zone, `${path}.zones[${index}]`));
  if (!remote && zones.length === 0) fail(`${path}.zones`, "a model needs at least one zone");

  const parts = readArray(model, "parts", path).map((rawPart, index): ModelPart => {
    const partPath = `${path}.parts[${index}]`;
    const part = asObject(rawPart, partPath);
    const zone = readZone(readString(part, "zone", partPath), `${partPath}.zone`);
    if (!zones.includes(zone)) fail(`${partPath}.zone`, `zone "${zone}" is not listed in zones`);
    return { mesh: readString(part, "mesh", partPath), zone, label: readString(part, "label", partPath) };
  });
  const meshes = parts.map((part) => part.mesh);
  const duplicate = meshes.find((mesh, index) => meshes.indexOf(mesh) !== index);
  if (duplicate) fail(`${path}.parts`, `mesh "${duplicate}" is mapped more than once`);
  const unusedZone = zones.find((zone) => !parts.some((part) => part.zone === zone));
  if (unusedZone) fail(`${path}.zones`, `zone "${unusedZone}" has no parts`);

  const textureColors = parseTextureColors(model["textureColors"], zones, `${path}.textureColors`, !remote);

  const poster = asObject(model["poster"], `${path}.poster`);
  const readPosterSize = remote ? readNonNegativeInteger : readPositiveInteger;

  return {
    src,
    version: readPositiveInteger(model, "version", path),
    productId: readString(model, "productId", path),
    productHandle: readString(model, "productHandle", path),
    sourcePack: readString(model, "sourcePack", path),
    bytes: readPositiveInteger(model, "bytes", path),
    poster: {
      src: remote ? (readOptionalString(poster, "src", `${path}.poster`) ?? "") : readString(poster, "src", `${path}.poster`),
      width: readPosterSize(poster, "width", `${path}.poster`),
      height: readPosterSize(poster, "height", `${path}.poster`),
    },
    appliedRotationYDegrees: readInteger(model, "appliedRotationYDegrees", path),
    zones,
    parts,
    textureColors,
  };
}

/** Validation of the whole manifest at the system boundary (data from JSON). */
export function parseModelManifest(raw: unknown): ModelManifest {
  const manifest = asObject(raw, "manifest");
  const license = asObject(manifest["license"], "manifest.license");
  const status = readString(license, "status", "manifest.license");
  if (status !== "confirmed" && status !== "unconfirmed") fail("manifest.license.status", `unknown status "${status}"`);

  const models = readArray(manifest, "models", "manifest").map((model, index) => parseSneakerModel(model, `manifest.models[${index}]`));
  const remote = models.find((model) => isRemoteModelSrc(model.src));
  if (remote) fail("manifest.models", `"${remote.src}": the manifest describes local files only — remote models are configured automatically`);
  const sources = models.map((model) => model.src);
  const duplicate = sources.find((src, index) => sources.indexOf(src) !== index);
  if (duplicate) fail("manifest.models", `model "${duplicate}" is listed more than once`);

  return {
    version: readPositiveInteger(manifest, "version", "manifest"),
    license: {
      status,
      origin: readString(license, "origin", "manifest.license"),
      usage: readString(license, "usage", "manifest.license"),
    },
    models,
  };
}
