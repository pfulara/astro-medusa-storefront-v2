/**
 * Logical identifier of a 3D model (`src` in the manifest, product's `metadata.model_3d`,
 * the shoe design's `modelSrc`) versus the file on disk.
 *
 * Since stage 13 `src` (e.g. `/models/sneakers/urban-runner.glb`) is a key,
 * not a file URL: GLB files live outside `public/` and the browser fetches them
 * only through the signed URL of the `/api/models/<file>` endpoint
 * (`model-access.ts`). The `src` value deliberately did not change — it goes into
 * `designId` and into product data in Medusa.
 */

export const MODEL_SRC_PREFIX = "/models/sneakers/";

/** Model file name: `<handle>.glb` or versioned `<handle>.v<n>.glb`. */
const MODEL_FILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.v\d+)?\.glb$/;

export function isModelFileName(file: string): boolean {
  return MODEL_FILE_PATTERN.test(file);
}

/** File name from the logical `src`; `null` when `src` does not have the expected format. */
export function modelFileFromSrc(src: string): string | null {
  if (!src.startsWith(MODEL_SRC_PREFIX)) return null;
  const file = src.slice(MODEL_SRC_PREFIX.length);
  return isModelFileName(file) ? file : null;
}

/**
 * Stage 16: `metadata.model_3d` may also be the URL of a GLB file hosted
 * outside the storefront (S3, Supabase Storage, CDN, local Medusa `static/`).
 * The remote URL is then the model identifier (`modelSrc`) — like the local
 * key — and the file is fetched by the Astro server (`remote-model-cache.ts`).
 */
export function isRemoteModelSrc(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

/** Longest accepted URL — protects the signature and headers from absurd values. */
const MAX_REMOTE_URL_LENGTH = 2048;

/**
 * Validation of a remote model URL. Allowed: `https:` (any host) and
 * `http:` only for the `BACKEND_URL` host — local Medusa serves files
 * over http. No credentials in the URL and no fragment.
 *
 * @param httpOrigin origin (`protocol//host:port`) allowed for `http:`; `null` = https only.
 */
export function parseRemoteModelUrl(src: string, httpOrigin: string | null): URL | null {
  if (src.length > MAX_REMOTE_URL_LENGTH || !isRemoteModelSrc(src)) return null;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "" || url.hash !== "") return null;
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && httpOrigin !== null && url.origin === httpOrigin) return url;
  return null;
}

/** Origin allowed for `http:` based on `BACKEND_URL` (only when it is itself an http URL). */
export function httpOriginFromBackendUrl(backendUrl: string | null | undefined): string | null {
  const value = backendUrl?.trim() ?? "";
  if (value === "") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}
