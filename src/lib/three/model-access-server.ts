import { MODEL_URL_SECRET } from "astro:env/server";
import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getStoreConfig } from "@/lib/store/env";
import { getModelManifest } from "./model-manifest";
import {
  handleModelRequest,
  handleRemoteModelRequest,
  signModelUrl,
  signRemoteModelUrl,
  type ModelEncoding,
  type ModelFileInfo,
  type ModelRequest,
  type PrecompressedEncoding,
} from "./model-access";
import { httpOriginFromBackendUrl, isRemoteModelSrc, MODEL_SRC_PREFIX, modelFileFromSrc, parseRemoteModelUrl } from "./model-files";
import { createRemoteModelCache, type RemoteModelCache } from "./remote-model-cache";

/**
 * Server-side dependencies of the `model-access.ts` module: the env secret, the file directory
 * and the manifest (server only — imported by `ModelViewer.astro` and the endpoint).
 */

/**
 * GLB files live outside `public/` and outside the bundle. The path is resolved from the
 * process working directory: the server (`astro dev`, `node dist/server/entry.mjs`)
 * must start from the project directory, and the deployment must include `private/`.
 */
const MODELS_DIR = resolve(process.cwd(), "private", ...MODEL_SRC_PREFIX.split("/").filter(Boolean));

const MIN_SECRET_LENGTH = 32;

let secret: string | null = null;

/**
 * Signing secret. A missing `MODEL_URL_SECRET` does not block the store (`mock` mode must
 * work without configuration): the process generates its own random secret. URLs issued before a
 * restart or by another instance then stop working (403 → the viewer
 * shows an error and the gallery), so in production the variable should be set.
 */
function getSecret(): string {
  if (secret !== null) return secret;
  const configured = MODEL_URL_SECRET?.trim() ?? "";
  if (configured.length === 0) {
    console.warn("[models] MODEL_URL_SECRET is not set — using a random per-process secret (model links break on restart).");
    secret = randomBytes(32).toString("base64url");
  } else {
    if (configured.length < MIN_SECRET_LENGTH) {
      console.warn(`[models] MODEL_URL_SECRET is shorter than ${MIN_SECRET_LENGTH} characters — use a longer random value.`);
    }
    secret = configured;
  }
  return secret;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Validation of a remote model URL: https or http for the `BACKEND_URL`
 * host (local Medusa). Evaluated on every use — configuration belongs to env.
 */
export function validateRemoteModelUrl(src: string): URL | null {
  const config = getStoreConfig();
  return parseRemoteModelUrl(src, config.mode === "medusa" ? httpOriginFromBackendUrl(config.backendUrl) : null);
}

/** Signed model URL for the `data-model-src` attribute; `null` for an invalid `src`. */
export function modelUrlFor(src: string): string | null {
  if (isRemoteModelSrc(src)) {
    const url = validateRemoteModelUrl(src);
    return url === null ? null : signRemoteModelUrl(url.toString(), getSecret(), nowSeconds());
  }
  return signModelUrl(src, getSecret(), nowSeconds());
}

let remoteCache: RemoteModelCache | null = null;

/**
 * Shared process cache of remote models (the product page reads the model
 * structure from it, the endpoint — the file). Disk: the system temp directory.
 */
export function getRemoteModelCache(): RemoteModelCache {
  remoteCache ??= createRemoteModelCache({
    diskDir: join(tmpdir(), "astro-storefront-remote-models"),
    validate: validateRemoteModelUrl,
  });
  return remoteCache;
}

function lookupModel(file: string): ModelFileInfo | null {
  const model = getModelManifest().models.find((entry) => modelFileFromSrc(entry.src) === file);
  return model ? { version: model.version, bytes: model.bytes } : null;
}

/** File extension of the variant — the same as in `scripts/compress-models.mjs`. */
const VARIANT_EXTENSION: Record<ModelEncoding, string> = { br: ".br", gzip: ".gz", identity: "" };

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readModel(file: string, encoding: ModelEncoding): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const data = await readFile(resolve(MODELS_DIR, file + VARIANT_EXTENSION[encoding]));
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function mtimeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * `.br`/`.gz` variants no older than the GLB. An older variant (model replaced
 * without re-running `npm run models:compress`) is skipped — otherwise the server
 * would send the previous model version with the new one's ETag.
 */
async function precompressedVariants(file: string): Promise<PrecompressedEncoding[]> {
  const source = await mtimeOf(resolve(MODELS_DIR, file));
  if (source === null) return [];
  const encodings: PrecompressedEncoding[] = ["br", "gzip"];
  const fresh = await Promise.all(
    encodings.map(async (encoding) => {
      const mtime = await mtimeOf(resolve(MODELS_DIR, file + VARIANT_EXTENSION[encoding]));
      return mtime !== null && mtime >= source;
    }),
  );
  return encodings.filter((_, index) => fresh[index]);
}

export function serveModel(request: ModelRequest): Promise<Response> {
  return handleModelRequest(request, {
    secret: getSecret(),
    nowSeconds: nowSeconds(),
    lookup: lookupModel,
    read: readModel,
    precompressed: precompressedVariants,
    // Only the file name (from the whitelist) and the reason — no signature parameters.
    report: (file, reason) => console.warn(`[models] ${file}: request rejected (${reason})`),
  });
}

export function serveRemoteModel(request: ModelRequest): Promise<Response> {
  const cache = getRemoteModelCache();
  return handleRemoteModelRequest(request, {
    secret: getSecret(),
    nowSeconds: nowSeconds(),
    validate: validateRemoteModelUrl,
    load: async (url) => {
      const result = await cache.get(url);
      if (!result.ok) return { ok: false, reason: `download_failed: ${result.error}` };
      return { ok: true, version: result.model.version, bytes: result.model.bytes, available: result.available(), read: result.read };
    },
    // Address hash and reason — no address (may contain bucket access tokens) and no signature.
    report: (file, reason) => console.warn(`[models] remote ${file}: request rejected (${reason})`),
  });
}
