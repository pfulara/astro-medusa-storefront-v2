import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isModelFileName, modelFileFromSrc } from "./model-files";

/**
 * Signed 3D model URLs and handling of requests to the `/api/models/<file>` endpoint
 * (stage 13). The module is pure: the secret, time, manifest and file read
 * are supplied from outside (`model-access-server.ts`), so it can be
 * tested without the Astro environment and without files.
 *
 * What this does NOT protect: the model is rendered by Three.js in the browser, so the full
 * file reaches the client anyway and can be extracted with developer
 * tools. The mechanism hinders hotlinking, mass downloading from fixed
 * URLs and indexing — it is not intellectual property protection.
 */

export const MODEL_ENDPOINT_PREFIX = "/api/models/";

/**
 * Validity window (seconds). `expires` is the end of the NEXT full window, so
 * a link lives 1–2 h, and within one window the URL is identical — the browser
 * can use its cache between page views.
 */
export const MODEL_URL_WINDOW_SECONDS = 3600;

function payload(file: string, expires: number): string {
  return `${file}\n${expires}`;
}

function sign(file: string, expires: number, secret: string): string {
  return createHmac("sha256", secret).update(payload(file, expires)).digest("base64url");
}

export function modelUrlExpiry(nowSeconds: number): number {
  return (Math.floor(nowSeconds / MODEL_URL_WINDOW_SECONDS) + 2) * MODEL_URL_WINDOW_SECONDS;
}

/** Signed file URL; `null` when `src` is not in the model identifier format. */
export function signModelUrl(src: string, secret: string, nowSeconds: number): string | null {
  const file = modelFileFromSrc(src);
  if (file === null) return null;
  const expires = modelUrlExpiry(nowSeconds);
  return `${MODEL_ENDPOINT_PREFIX}${file}?e=${expires}&s=${sign(file, expires, secret)}`;
}

export type ModelSignatureCheck =
  | { ok: true; expires: number }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "bad_signature" };

export function verifyModelSignature(
  file: string,
  rawExpires: string | null,
  rawSignature: string | null,
  secret: string,
  nowSeconds: number,
): ModelSignatureCheck {
  if (rawExpires === null || rawSignature === null) return { ok: false, reason: "missing" };
  if (!/^\d{1,12}$/.test(rawExpires) || !/^[A-Za-z0-9_-]{43}$/.test(rawSignature)) return { ok: false, reason: "malformed" };
  const expires = Number(rawExpires);
  // We check the signature before the time, so as not to reveal whether a forged link "would be" valid.
  const expected = Buffer.from(sign(file, expires, secret), "base64url");
  const given = Buffer.from(rawSignature, "base64url");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "bad_signature" };
  if (expires <= nowSeconds) return { ok: false, reason: "expired" };
  // The server does not issue links valid longer than two windows — a longer one means e.g. the server clock was set back.
  if (expires - nowSeconds > 2 * MODEL_URL_WINDOW_SECONDS) return { ok: false, reason: "malformed" };
  return { ok: true, expires };
}

export interface ModelFileInfo {
  version: number;
  bytes: number;
}

/**
 * Transfer encoding (stage 14). The `br`/`gzip` variants are the `<file>.br` /
 * `<file>.gz` files prepared at build time (`scripts/compress-models.mjs`) —
 * brotli q11 is too slow to compute on every request, and the Node adapter
 * does not compress responses itself.
 */
export type ModelEncoding = "br" | "gzip" | "identity";
export type PrecompressedEncoding = Exclude<ModelEncoding, "identity">;

/** Server preference order when the client's `q` is equal. */
const ENCODING_PREFERENCE: readonly ModelEncoding[] = ["br", "gzip", "identity"];

const ETAG_SUFFIX: Record<ModelEncoding, string> = { br: "-br", gzip: "-gz", identity: "" };

/**
 * Encoding selection per `Accept-Encoding` (RFC 9110 §12.5.3) among the
 * available variants. The highest `q > 0` wins; on a tie the server
 * preference (br > gzip > identity). No header → identity. When the client
 * excludes everything (`identity;q=0` with no other options), the server still sends
 * the raw file instead of 406 — the RFC allows it, and the viewer gets the model.
 */
export function negotiateModelEncoding(header: string | null, available: readonly PrecompressedEncoding[]): ModelEncoding {
  if (header === null || header.trim() === "") return "identity";
  const weights = new Map<string, number>();
  for (const part of header.split(",")) {
    const [rawCoding = "", ...params] = part.split(";");
    const coding = rawCoding.trim().toLowerCase();
    if (coding === "") continue;
    let q = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*([01](?:\.\d{0,3})?)\s*$/i.exec(param);
      if (match?.[1] !== undefined) q = Number(match[1]);
    }
    // Duplicate: the first occurrence applies.
    if (!weights.has(coding)) weights.set(coding, q);
  }
  const weightOf = (encoding: ModelEncoding): number => {
    const explicit = weights.get(encoding) ?? (encoding === "gzip" ? weights.get("x-gzip") : undefined);
    if (explicit !== undefined) return explicit;
    const wildcard = weights.get("*");
    if (wildcard !== undefined) return wildcard;
    // Unlisted identity is acceptable (unless excluded via `*;q=0`),
    // but with the lowest weight — any encoding listed by the client wins.
    return encoding === "identity" ? 0.0001 : 0;
  };
  let best: ModelEncoding = "identity";
  let bestWeight = 0;
  for (const encoding of ENCODING_PREFERENCE) {
    if (encoding !== "identity" && !available.includes(encoding)) continue;
    const weight = weightOf(encoding);
    if (weight > bestWeight) {
      best = encoding;
      bestWeight = weight;
    }
  }
  return best;
}

export interface ModelRequestDeps {
  secret: string;
  nowSeconds: number;
  /** The manifest model for a file name; `null` → 404 (file whitelist). */
  lookup: (file: string) => ModelFileInfo | null;
  /**
   * File contents in the given encoding (`identity` = the GLB itself); `null` when
   * the file (or variant) is not on disk.
   */
  read: (file: string, encoding: ModelEncoding) => Promise<Uint8Array<ArrayBuffer> | null>;
  /**
   * Available current precompressed variants. None (e.g. `astro dev` before the
   * first build) → raw file. Default: none.
   */
  precompressed?: (file: string) => Promise<readonly PrecompressedEncoding[]>;
  /** Report of a rejected request (without signature parameters). */
  report?: (file: string, reason: string) => void;
}

export interface ModelRequest {
  method: string;
  /** Path parameter (file name) — untrusted. */
  file: string | undefined;
  url: URL;
  headers: Headers;
}

const ALLOWED_METHODS = "GET, HEAD";

function textResponse(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header.split(",").some((value) => {
    const tag = value.trim();
    return tag === "*" || tag === etag || tag === `W/${etag}`;
  });
}

export async function handleModelRequest(request: ModelRequest, deps: ModelRequestDeps): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return textResponse(405, "Method not allowed.", { allow: ALLOWED_METHODS });

  const file = request.file ?? "";
  // A name from untrusted input does not become a path: only the pattern + the manifest whitelist.
  const info = isModelFileName(file) ? deps.lookup(file) : null;
  if (info === null) return textResponse(404, "Not found.");

  // Embedding the model on a foreign page. A missing header (curl, old browsers) is decided by the signature.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    deps.report?.(file, "cross_site");
    return textResponse(403, "Forbidden.");
  }

  const check = verifyModelSignature(
    file,
    request.url.searchParams.get("e"),
    request.url.searchParams.get("s"),
    deps.secret,
    deps.nowSeconds,
  );
  if (!check.ok) {
    deps.report?.(file, check.reason);
    return textResponse(403, check.reason === "expired" ? "This link has expired." : "Forbidden.");
  }

  const available = (await deps.precompressed?.(file)) ?? [];
  return respondWithModel({
    method,
    headers: request.headers,
    etagBase: `${file}-v${info.version}-${info.bytes}`,
    maxAge: Math.min(check.expires - deps.nowSeconds, MODEL_URL_WINDOW_SECONDS),
    available,
    read: (encoding) => deps.read(file, encoding),
    // The manifest points to a file that does not exist — a deployment error (e.g. missing `private/` directory).
    onMissing: () => deps.report?.(file, "file_missing"),
  });
}

interface ModelResponseInput {
  method: "GET" | "HEAD";
  headers: Headers;
  /** ETag without the encoding suffix and without quotes — must change together with the file contents. */
  etagBase: string;
  maxAge: number;
  available: readonly PrecompressedEncoding[];
  read: (encoding: ModelEncoding) => Promise<Uint8Array<ArrayBuffer> | null>;
  onMissing: () => void;
}

/** Shared response for local and remote models: encoding negotiation, ETag/304, protective headers. */
async function respondWithModel(input: ModelResponseInput): Promise<Response> {
  const encoding = negotiateModelEncoding(input.headers.get("accept-encoding"), input.available);
  const baseHeaders = (variant: ModelEncoding): Record<string, string> => ({
    "cache-control": `private, max-age=${input.maxAge}`,
    // The ETag distinguishes variants — otherwise a cache could serve brotli to a client without `br`.
    etag: `"${input.etagBase}${ETAG_SUFFIX[variant]}"`,
    vary: "Accept-Encoding",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "x-robots-tag": "noindex",
  });
  const headers = baseHeaders(encoding);
  if (etagMatches(input.headers.get("if-none-match"), headers["etag"] ?? "")) return new Response(null, { status: 304, headers });

  let variant = encoding;
  let data = await input.read(variant);
  if (data === null && variant !== "identity") {
    // The variant disappeared between the check and the read — raw file instead of an error.
    variant = "identity";
    data = await input.read(variant);
  }
  if (data === null) {
    input.onMissing();
    return textResponse(404, "Not found.");
  }
  const body = input.method === "HEAD" ? null : new Blob([data]);
  return new Response(body, {
    status: 200,
    headers: {
      ...baseHeaders(variant),
      "content-type": "model/gltf-binary",
      // A set `Content-Encoding` also keeps reverse proxies from compressing the response again.
      ...(variant === "identity" ? {} : { "content-encoding": variant }),
      "content-length": String(data.byteLength),
    },
  });
}

/* ------------------------------------------------------------------------ */
/* Remote models (stage 16)                                                  */
/* ------------------------------------------------------------------------ */

/**
 * Link to a remote model: `/api/models/remote/<hash>.glb?u=<url>&e=&s=`.
 * The signature covers the whole URL (`remote:<url>` — a local key cannot
 * contain `:`, so signatures of both kinds do not overlap). The server fetches
 * only a URL it signed itself, so the `u` parameter does not open SSRF.
 * The file name in the path is a hash of the URL — readable in network tools
 * and checked, but irrelevant to security.
 */
export const REMOTE_MODEL_ENDPOINT_PREFIX = "/api/models/remote/";

const REMOTE_FILE_PATTERN = /^[0-9a-f]{16}\.glb$/;

function remoteKey(url: string): string {
  return `remote:${url}`;
}

export function remoteModelFileName(url: string): string {
  return `${createHash("sha256").update(url).digest("hex").slice(0, 16)}.glb`;
}

export function signRemoteModelUrl(url: string, secret: string, nowSeconds: number): string {
  const expires = modelUrlExpiry(nowSeconds);
  const query = new URLSearchParams({ u: url, e: String(expires), s: sign(remoteKey(url), expires, secret) });
  return `${REMOTE_MODEL_ENDPOINT_PREFIX}${remoteModelFileName(url)}?${query.toString()}`;
}

export type RemoteModelLoad =
  | {
      ok: true;
      version: number;
      bytes: number;
      available: readonly PrecompressedEncoding[];
      read: (encoding: ModelEncoding) => Promise<Uint8Array<ArrayBuffer> | null>;
    }
  | { ok: false; reason: string };

export interface RemoteModelRequestDeps {
  secret: string;
  nowSeconds: number;
  /** Re-validation of the URL (protocol, host for `http:`) — also for signed links. */
  validate: (url: string) => URL | null;
  /** Fetch / cache read. Called only after signature verification. */
  load: (url: URL) => Promise<RemoteModelLoad>;
  /** Report of a rejected request (URL hash, without signature parameters). */
  report?: (file: string, reason: string) => void;
}

export async function handleRemoteModelRequest(request: ModelRequest, deps: RemoteModelRequestDeps): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return textResponse(405, "Method not allowed.", { allow: ALLOWED_METHODS });

  const file = request.file ?? "";
  const rawUrl = request.url.searchParams.get("u");
  if (!REMOTE_FILE_PATTERN.test(file) || rawUrl === null || remoteModelFileName(rawUrl) !== file) {
    return textResponse(404, "Not found.");
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    deps.report?.(file, "cross_site");
    return textResponse(403, "Forbidden.");
  }
  const check = verifyModelSignature(
    remoteKey(rawUrl),
    request.url.searchParams.get("e"),
    request.url.searchParams.get("s"),
    deps.secret,
    deps.nowSeconds,
  );
  if (!check.ok) {
    deps.report?.(file, check.reason);
    return textResponse(403, check.reason === "expired" ? "This link has expired." : "Forbidden.");
  }
  // Signed but disallowed URL (e.g. changed BACKEND_URL) — the server does not fetch it.
  const url = deps.validate(rawUrl);
  if (url === null) {
    deps.report?.(file, "url_not_allowed");
    return textResponse(403, "Forbidden.");
  }

  const loaded = await deps.load(url);
  if (!loaded.ok) {
    deps.report?.(file, loaded.reason);
    return textResponse(502, "The 3D model is not available.");
  }
  return respondWithModel({
    method,
    headers: request.headers,
    etagBase: `${file.slice(0, -4)}-v${loaded.version}-${loaded.bytes}`,
    maxAge: Math.min(check.expires - deps.nowSeconds, MODEL_URL_WINDOW_SECONDS),
    available: loaded.available,
    read: loaded.read,
    onMissing: () => deps.report?.(file, "file_missing"),
  });
}
