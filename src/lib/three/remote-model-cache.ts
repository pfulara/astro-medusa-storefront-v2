import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";
import type { ModelEncoding, PrecompressedEncoding } from "./model-access";
import { parseGlb, SUPPORTED_REQUIRED_EXTENSIONS, type GlbInfo } from "./model-gltf-json";

/**
 * Fetching and caching GLB models referenced by URL in `metadata.model_3d`
 * (stage 16). The module knows neither Astro nor env: `fetch`, the clock, the disk directory
 * and URL validation come from outside (`model-config.ts`), so tests
 * use a `fetch` mock with no network.
 *
 * - limits: size (64 MB, also without `Content-Length`), timeout (20 s),
 *   GLB header, supported extensions; redirects are checked with the same
 *   validation as the source URL,
 * - in-memory cache (byte limit, least recently used evicted) and on-disk cache
 *   (survives restarts; byte limit, oldest files evicted),
 * - conditional revalidation (`ETag` / `Last-Modified`) at most every 10 minutes;
 *   revalidation failure → current version with a warning in the log,
 * - gzip computed before the first response, brotli in the background (zlib thread pool,
 *   without blocking the event loop).
 */

export const REMOTE_MODEL_LIMITS = {
  maxBytes: 64 * 1024 * 1024,
  timeoutMs: 20_000,
  revalidateMs: 10 * 60 * 1000,
  memoryBytes: 256 * 1024 * 1024,
  diskBytes: 1024 * 1024 * 1024,
  maxRedirects: 3,
} as const;

export interface RemoteModel {
  url: string;
  /** Positive integer derived from the content hash — goes into `designId` (`modelVersion`). */
  version: number;
  sha256: string;
  bytes: number;
  info: GlbInfo;
}

/**
 * Result tied to a specific file version: reading variants keeps working
 * even if the entry is evicted from memory mid-response.
 */
export interface RemoteModelHandle {
  model: RemoteModel;
  available(): readonly PrecompressedEncoding[];
  read(encoding: ModelEncoding): Promise<Uint8Array<ArrayBuffer> | null>;
}

export type RemoteModelResult = ({ ok: true } & RemoteModelHandle) | { ok: false; error: string };

interface Validators {
  etag: string | null;
  lastModified: string | null;
}

interface Entry {
  model: RemoteModel;
  validators: Validators;
  checkedAt: number;
  data: Uint8Array<ArrayBuffer>;
  gzip: Uint8Array<ArrayBuffer> | null;
  br: Uint8Array<ArrayBuffer> | null;
}

export interface RemoteModelCacheOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** Disk cache directory; `null` = memory only. */
  diskDir: string | null;
  /** URL validation (source and redirects). */
  validate: (url: string) => URL | null;
  limits?: Partial<Record<keyof typeof REMOTE_MODEL_LIMITS, number>>;
  log?: (message: string) => void;
}

export interface RemoteModelCache {
  get(url: URL): Promise<RemoteModelResult>;
  /** Finishes background compression (tests). */
  idle(): Promise<void>;
}

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

function toBytes(buffer: Buffer): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(buffer.byteLength));
  copy.set(buffer);
  return copy;
}

export function versionFromSha256(hex: string): number {
  // 31 bits of the hash: a positive, safe integer (the project schema requires `modelVersion: number`).
  return (Number.parseInt(hex.slice(0, 8), 16) >>> 1) || 1;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.name === "TimeoutError" || error.name === "AbortError" ? "timed out" : error.message;
  return String(error);
}

class FetchFailure extends Error {}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

interface DiskMeta {
  url: string;
  sha256: string;
  etag: string | null;
  lastModified: string | null;
  checkedAt: number;
}

function parseDiskMeta(raw: string, url: string): DiskMeta | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const meta: Record<string, unknown> = { ...value };
  const optional = (key: string): string | null | undefined => {
    const field = meta[key];
    return field === null || typeof field === "string" ? field : undefined;
  };
  const etag = optional("etag");
  const lastModified = optional("lastModified");
  const { sha256, checkedAt } = meta;
  if (meta["url"] !== url || typeof sha256 !== "string" || typeof checkedAt !== "number") return null;
  if (etag === undefined || lastModified === undefined) return null;
  return { url, sha256, etag, lastModified, checkedAt };
}

export function createRemoteModelCache(options: RemoteModelCacheOptions): RemoteModelCache {
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const limits: Record<keyof typeof REMOTE_MODEL_LIMITS, number> = { ...REMOTE_MODEL_LIMITS, ...options.limits };
  const log = options.log ?? ((message: string) => console.warn(`[models] ${message}`));

  const memory = new Map<string, Entry>();
  const inflight = new Map<string, Promise<RemoteModelResult>>();
  const background = new Set<Promise<void>>();

  const keyOf = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 32);
  const diskPath = (url: string, suffix: string) => (options.diskDir === null ? null : join(options.diskDir, `${keyOf(url)}${suffix}`));

  function handle(entry: Entry): RemoteModelResult {
    return {
      ok: true,
      model: entry.model,
      available() {
        const encodings: PrecompressedEncoding[] = [];
        if (entry.br) encodings.push("br");
        if (entry.gzip) encodings.push("gzip");
        return encodings;
      },
      read(encoding) {
        return Promise.resolve(encoding === "br" ? entry.br : encoding === "gzip" ? entry.gzip : entry.data);
      },
    };
  }

  function entrySize(entry: Entry): number {
    return entry.data.byteLength + (entry.gzip?.byteLength ?? 0) + (entry.br?.byteLength ?? 0);
  }

  function remember(url: string, entry: Entry): void {
    memory.delete(url);
    memory.set(url, entry);
    let total = 0;
    for (const value of memory.values()) total += entrySize(value);
    // Map preserves insertion order: the first entries are the least recently used.
    for (const [key, value] of memory) {
      if (total <= limits.memoryBytes || key === url) break;
      memory.delete(key);
      total -= entrySize(value);
    }
  }

  async function writeDisk(url: string, suffix: string, data: Uint8Array | string): Promise<void> {
    const path = diskPath(url, suffix);
    if (path === null || options.diskDir === null) return;
    try {
      await mkdir(options.diskDir, { recursive: true });
      const temp = `${path}.${process.pid}.tmp`;
      await writeFile(temp, data);
      await rename(temp, path);
    } catch (error) {
      // Disk is only an accelerator — a write failure does not break the response.
      log(`disk cache write failed (${errorMessage(error)})`);
    }
  }

  async function readDisk(url: string, suffix: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const path = diskPath(url, suffix);
    if (path === null) return null;
    try {
      return toBytes(await readFile(path));
    } catch (error) {
      if (!isNotFound(error)) log(`disk cache read failed (${errorMessage(error)})`);
      return null;
    }
  }

  async function pruneDisk(): Promise<void> {
    const dir = options.diskDir;
    if (dir === null) return;
    try {
      const names = await readdir(dir);
      const files = await Promise.all(
        names.map(async (name) => {
          const info = await stat(join(dir, name));
          return { name, size: info.size, mtime: info.mtimeMs };
        }),
      );
      let total = files.reduce((sum, file) => sum + file.size, 0);
      for (const file of files.sort((a, b) => a.mtime - b.mtime)) {
        if (total <= limits.diskBytes) break;
        await unlink(join(dir, file.name));
        total -= file.size;
      }
    } catch (error) {
      if (!isNotFound(error)) log(`disk cache cleanup failed (${errorMessage(error)})`);
    }
  }

  function track(task: Promise<void>): void {
    background.add(task);
    void task.finally(() => background.delete(task));
  }

  function compressBrotliLater(url: string, entry: Entry): void {
    track(
      brotliAsync(entry.data, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: entry.data.byteLength,
        },
      })
        .then(async (compressed) => {
          // The model may have been replaced in the meantime — the variant is only for the same content.
          entry.br = toBytes(compressed);
          await writeDisk(url, `.${entry.model.sha256.slice(0, 16)}.br`, entry.br);
        })
        .catch((error: unknown) => log(`brotli compression failed (${errorMessage(error)})`)),
    );
  }

  async function readBody(response: Response): Promise<Uint8Array<ArrayBuffer>> {
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > limits.maxBytes) {
      throw new FetchFailure(`file is larger than ${limits.maxBytes} bytes`);
    }
    if (response.body === null) throw new FetchFailure("empty response");
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limits.maxBytes) {
        await reader.cancel();
        throw new FetchFailure(`file is larger than ${limits.maxBytes} bytes`);
      }
      chunks.push(value);
    }
    const data = new Uint8Array(new ArrayBuffer(total));
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return data;
  }

  /** Request with manual redirect handling (every URL goes through validation). */
  async function request(url: string, validators: Validators | null): Promise<Response> {
    const signal = AbortSignal.timeout(limits.timeoutMs);
    let current = url;
    for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
      const headers: Record<string, string> = { accept: "model/gltf-binary, application/octet-stream;q=0.9, */*;q=0.1" };
      if (validators?.etag) headers["if-none-match"] = validators.etag;
      if (validators?.lastModified) headers["if-modified-since"] = validators.lastModified;
      const response = await fetchImpl(current, { headers, redirect: "manual", signal });
      if (response.status < 300 || response.status >= 400 || response.status === 304) return response;
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (location === null) throw new FetchFailure(`redirect ${response.status} without Location`);
      const next = options.validate(new URL(location, current).toString());
      if (next === null) throw new FetchFailure("redirect to a URL that is not allowed");
      current = next.toString();
    }
    throw new FetchFailure("too many redirects");
  }

  async function buildEntry(url: string, data: Uint8Array<ArrayBuffer>, validators: Validators, checkedAt: number): Promise<Entry> {
    const parsed = parseGlb(data);
    if (!parsed.ok) throw new FetchFailure(parsed.error);
    const unsupported = parsed.info.extensionsRequired.filter((name) => !SUPPORTED_REQUIRED_EXTENSIONS.has(name));
    if (unsupported.length > 0) throw new FetchFailure(`unsupported glTF extensions: ${unsupported.join(", ")}`);
    const sha256 = createHash("sha256").update(data).digest("hex");
    return {
      model: { url, version: versionFromSha256(sha256), sha256, bytes: data.byteLength, info: parsed.info },
      validators,
      checkedAt,
      data,
      gzip: null,
      br: null,
    };
  }

  async function finishEntry(url: string, entry: Entry, persist: boolean): Promise<void> {
    const variant = `.${entry.model.sha256.slice(0, 16)}`;
    if (entry.gzip === null) {
      entry.gzip = toBytes(await gzipAsync(entry.data, { level: 9 }));
      if (persist) await writeDisk(url, `${variant}.gz`, entry.gzip);
    }
    remember(url, entry);
    if (entry.br === null) compressBrotliLater(url, entry);
  }

  async function persistEntry(url: string, entry: Entry): Promise<void> {
    const variant = `.${entry.model.sha256.slice(0, 16)}`;
    await writeDisk(url, `${variant}.glb`, entry.data);
    await writeMeta(url, entry);
    track(pruneDisk());
  }

  async function writeMeta(url: string, entry: Entry): Promise<void> {
    const meta: DiskMeta = {
      url,
      sha256: entry.model.sha256,
      etag: entry.validators.etag,
      lastModified: entry.validators.lastModified,
      checkedAt: entry.checkedAt,
    };
    await writeDisk(url, ".json", JSON.stringify(meta));
  }

  async function loadFromDisk(url: string): Promise<Entry | null> {
    const path = diskPath(url, ".json");
    if (path === null) return null;
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      if (!isNotFound(error)) log(`disk cache read failed (${errorMessage(error)})`);
      return null;
    }
    const meta = parseDiskMeta(raw, url);
    if (meta === null) return null;
    const variant = `.${meta.sha256.slice(0, 16)}`;
    const data = await readDisk(url, `${variant}.glb`);
    if (data === null) return null;
    let entry: Entry;
    try {
      entry = await buildEntry(url, data, { etag: meta.etag, lastModified: meta.lastModified }, meta.checkedAt);
    } catch {
      return null;
    }
    if (entry.model.sha256 !== meta.sha256) return null;
    entry.gzip = await readDisk(url, `${variant}.gz`);
    entry.br = await readDisk(url, `${variant}.br`);
    return entry;
  }

  async function download(url: string, previous: Entry | null): Promise<RemoteModelResult> {
    try {
      const response = await request(url, previous?.validators ?? null);
      if (response.status === 304 && previous !== null) {
        await response.body?.cancel();
        previous.checkedAt = now();
        remember(url, previous);
        await writeMeta(url, previous);
        return handle(previous);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new FetchFailure(`HTTP ${response.status}`);
      }
      const data = await readBody(response);
      const validators = { etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified") };
      const entry = await buildEntry(url, data, validators, now());
      if (previous !== null && previous.model.sha256 === entry.model.sha256) {
        // Same content under new validators — keep the computed variants.
        entry.gzip = previous.gzip;
        entry.br = previous.br;
      }
      await finishEntry(url, entry, true);
      await persistEntry(url, entry);
      return handle(entry);
    } catch (error) {
      const message = errorMessage(error);
      if (previous !== null) {
        // Revalidation failed: the previously checked file keeps working; next attempt after `revalidateMs`.
        log(`revalidation failed, serving the cached model (${message})`);
        previous.checkedAt = now();
        remember(url, previous);
        return handle(previous);
      }
      return { ok: false, error: message };
    }
  }

  async function resolve(url: string): Promise<RemoteModelResult> {
    let entry = memory.get(url) ?? null;
    if (entry === null) {
      entry = await loadFromDisk(url);
      if (entry !== null) await finishEntry(url, entry, true);
    }
    if (entry !== null && now() - entry.checkedAt < limits.revalidateMs) {
      remember(url, entry);
      return handle(entry);
    }
    return download(url, entry);
  }

  return {
    get(url) {
      const key = url.toString();
      if (options.validate(key) === null) return Promise.resolve({ ok: false, error: "URL is not allowed" });
      const pending = inflight.get(key);
      if (pending) return pending;
      const task = resolve(key).finally(() => inflight.delete(key));
      inflight.set(key, task);
      return task;
    },
    async idle() {
      while (background.size > 0) await Promise.all([...background]);
    },
  };
}
