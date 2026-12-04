import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, brotliDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleRemoteModelRequest,
  MODEL_URL_WINDOW_SECONDS,
  remoteModelFileName,
  signModelUrl,
  signRemoteModelUrl,
  type RemoteModelRequestDeps,
} from "@/lib/three/model-access";
import { httpOriginFromBackendUrl, parseRemoteModelUrl } from "@/lib/three/model-files";
import { createRemoteModelCache, versionFromSha256, type RemoteModelCacheOptions } from "@/lib/three/remote-model-cache";
import { conventionalShoeGlb, glbWithNodes } from "./glb-builder";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";
const NOW = 1_796_206_500;
const MODEL_URL = "https://cdn.example.com/models/shoe.glb";
const LOCAL_MEDUSA = "http://localhost:9000";
const validate = (url: string) => parseRemoteModelUrl(url, httpOriginFromBackendUrl(LOCAL_MEDUSA));

describe("parseRemoteModelUrl", () => {
  it("https from any host; http only for the BACKEND_URL host", () => {
    expect(validate(MODEL_URL)?.toString()).toBe(MODEL_URL);
    expect(validate("http://localhost:9000/static/shoe.glb")?.host).toBe("localhost:9000");
    expect(validate("http://localhost:9001/static/shoe.glb")).toBeNull();
    expect(validate("http://cdn.example.com/shoe.glb")).toBeNull();
    expect(parseRemoteModelUrl("http://localhost:9000/static/shoe.glb", null)).toBeNull();
  });

  it("rejects credentials, a fragment, other protocols and overly long URLs", () => {
    expect(validate("https://user:pass@cdn.example.com/shoe.glb")).toBeNull();
    expect(validate("https://cdn.example.com/shoe.glb#x")).toBeNull();
    expect(validate("ftp://cdn.example.com/shoe.glb")).toBeNull();
    expect(validate("file:///etc/passwd")).toBeNull();
    expect(validate(`https://cdn.example.com/${"a".repeat(2100)}.glb`)).toBeNull();
  });

  it("origin for http only from BACKEND_URL over http", () => {
    expect(httpOriginFromBackendUrl(" http://localhost:9000/ ")).toBe("http://localhost:9000");
    expect(httpOriginFromBackendUrl("https://api.shop.com")).toBeNull();
    expect(httpOriginFromBackendUrl("")).toBeNull();
    expect(httpOriginFromBackendUrl(undefined)).toBeNull();
  });
});

const BODY = conventionalShoeGlb(new Uint8Array(4096).fill(7));

function remoteRequest(url: URL, init: { method?: string; headers?: Record<string, string>; file?: string } = {}) {
  return {
    method: init.method ?? "GET",
    file: init.file ?? url.pathname.split("/").pop(),
    url,
    headers: new Headers(init.headers ?? {}),
  };
}

function signed(modelUrl = MODEL_URL, now = NOW): URL {
  return new URL(signRemoteModelUrl(modelUrl, SECRET, now), "http://shop.test");
}

function remoteDeps(overrides: Partial<RemoteModelRequestDeps> = {}): RemoteModelRequestDeps {
  return {
    secret: SECRET,
    nowSeconds: NOW,
    validate,
    load: vi.fn<RemoteModelRequestDeps["load"]>(async () => ({
      ok: true,
      version: 42,
      bytes: BODY.byteLength,
      available: ["gzip"],
      read: async (encoding) => (encoding === "identity" ? BODY : encoding === "gzip" ? new Uint8Array([1, 2, 3]) : null),
    })),
    report: vi.fn<(file: string, reason: string) => void>(),
    ...overrides,
  };
}

describe("signRemoteModelUrl / handleRemoteModelRequest", () => {
  it("signed URL → 200 with the file; the name in the path is the URL hash", async () => {
    const url = signed();
    expect(url.pathname).toBe(`/api/models/remote/${remoteModelFileName(MODEL_URL)}`);
    expect(url.searchParams.get("u")).toBe(MODEL_URL);
    const deps = remoteDeps();
    const response = await handleRemoteModelRequest(remoteRequest(url), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("model/gltf-binary");
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BODY);
    expect(deps.load).toHaveBeenCalledWith(new URL(MODEL_URL));
  });

  it("a modified `u` URL (with a corrected hash) → 403 and no fetch", async () => {
    const url = signed();
    const other = "https://evil.example.com/internal.glb";
    url.searchParams.set("u", other);
    const deps = remoteDeps();
    const response = await handleRemoteModelRequest(remoteRequest(url, { file: remoteModelFileName(other) }), deps);
    expect(response.status).toBe(403);
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.report).toHaveBeenCalledWith(remoteModelFileName(other), "bad_signature");
  });

  it("unsigned, expired and cross-site → 403; hash not matching `u` → 404", async () => {
    const unsigned = signed();
    unsigned.searchParams.delete("s");
    expect((await handleRemoteModelRequest(remoteRequest(unsigned), remoteDeps())).status).toBe(403);

    const expired = await handleRemoteModelRequest(remoteRequest(signed()), remoteDeps({ nowSeconds: NOW + 3 * MODEL_URL_WINDOW_SECONDS }));
    expect(expired.status).toBe(403);
    expect(await expired.text()).toMatch(/expired/);

    const crossSite = await handleRemoteModelRequest(remoteRequest(signed(), { headers: { "sec-fetch-site": "cross-site" } }), remoteDeps());
    expect(crossSite.status).toBe(403);

    expect((await handleRemoteModelRequest(remoteRequest(signed(), { file: "0000000000000000.glb" }), remoteDeps())).status).toBe(404);
    expect((await handleRemoteModelRequest(remoteRequest(signed(), { file: "../etc/passwd" }), remoteDeps())).status).toBe(404);
    expect((await handleRemoteModelRequest(remoteRequest(signed(), { method: "POST" }), remoteDeps())).status).toBe(405);
  });

  it("a local key signature does not open a remote model (separate signature namespaces)", async () => {
    const local = new URL(signModelUrl("/models/sneakers/urban-runner.glb", SECRET, NOW) ?? "", "http://shop.test");
    const url = signed();
    url.searchParams.set("e", local.searchParams.get("e") ?? "");
    url.searchParams.set("s", local.searchParams.get("s") ?? "");
    expect((await handleRemoteModelRequest(remoteRequest(url), remoteDeps())).status).toBe(403);
  });

  it("signed but now disallowed URL (http outside BACKEND_URL) → 403 without fetching", async () => {
    const deps = remoteDeps();
    const response = await handleRemoteModelRequest(remoteRequest(signed("http://10.0.0.5/shoe.glb")), deps);
    expect(response.status).toBe(403);
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.report).toHaveBeenCalledWith(expect.any(String), "url_not_allowed");
  });

  it("fetch error → 502; encoding negotiation and 304 by ETag", async () => {
    const failed = await handleRemoteModelRequest(remoteRequest(signed()), remoteDeps({ load: async () => ({ ok: false, reason: "HTTP 404" }) }));
    expect(failed.status).toBe(502);

    const gzip = await handleRemoteModelRequest(remoteRequest(signed(), { headers: { "accept-encoding": "br, gzip" } }), remoteDeps());
    expect(gzip.headers.get("content-encoding")).toBe("gzip");
    const etag = gzip.headers.get("etag") ?? "";
    expect(etag).toMatch(/-v42-\d+-gz"$/);

    const notModified = await handleRemoteModelRequest(
      remoteRequest(signed(), { headers: { "accept-encoding": "gzip", "if-none-match": etag } }),
      remoteDeps(),
    );
    expect(notModified.status).toBe(304);
  });
});

/* ------------------------------------------------------------------------ */

interface FakeServer {
  fetch: typeof fetch;
  calls: { url: string; headers: Record<string, string> }[];
}

type Handler = (url: string, headers: Record<string, string>) => Response | Promise<Response>;

function fakeServer(handler: Handler): FakeServer {
  const calls: FakeServer["calls"] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => (headers[key] = value));
    calls.push({ url, headers });
    init?.signal?.throwIfAborted();
    return handler(url, headers);
  };
  return { fetch: fetchImpl, calls };
}

function glbResponse(body: Uint8Array, headers: Record<string, string> = {}): Response {
  return new Response(new Blob([new Uint8Array(body)]), { status: 200, headers: { "content-type": "model/gltf-binary", ...headers } });
}

describe("createRemoteModelCache", () => {
  let dir: string;
  let clock: number;
  let log: ReturnType<typeof vi.fn<(message: string) => void>>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "remote-models-test-"));
    clock = 1_000_000;
    log = vi.fn<(message: string) => void>();
  });
  const created: { idle(): Promise<void> }[] = [];
  afterEach(async () => {
    // Background brotli compression writes to disk — we finish it before removing the directory.
    await Promise.all(created.splice(0).map((instance) => instance.idle()));
    await rm(dir, { recursive: true, force: true });
  });

  function cache(server: FakeServer, overrides: Partial<RemoteModelCacheOptions> = {}) {
    const instance = createRemoteModelCache({ fetch: server.fetch, now: () => clock, diskDir: dir, validate, log, ...overrides });
    created.push(instance);
    return instance;
  }

  it("fetches, checks the GLB, computes the version from the hash and the gzip/br variants", async () => {
    const server = fakeServer(() => glbResponse(BODY, { etag: '"v1"' }));
    const remote = cache(server);
    const result = await remote.get(new URL(MODEL_URL));
    if (!result.ok) throw new Error(result.error);
    expect(result.model).toMatchObject({ url: MODEL_URL, bytes: BODY.byteLength });
    expect(result.model.version).toBe(versionFromSha256(result.model.sha256));
    expect(result.model.version).toBeGreaterThan(0);
    expect(result.model.info.nodes.map((node) => node.name)).toContain("Upper");
    // gzip is ready before the first response; brotli is computed in the background (it may already be ready).
    expect(result.available()).toContain("gzip");
    expect(gunzipSync(Buffer.from((await result.read("gzip")) ?? new Uint8Array()))).toEqual(Buffer.from(BODY));

    await remote.idle();
    expect(result.available()).toEqual(["br", "gzip"]);
    expect(brotliDecompressSync(Buffer.from((await result.read("br")) ?? new Uint8Array()))).toEqual(Buffer.from(BODY));
    expect(server.calls).toHaveLength(1);
  });

  it("parallel requests share a single fetch; subsequent ones in the revalidation window do not query the server", async () => {
    const server = fakeServer(() => glbResponse(BODY));
    const remote = cache(server);
    await Promise.all([remote.get(new URL(MODEL_URL)), remote.get(new URL(MODEL_URL))]);
    clock += 9 * 60 * 1000;
    await remote.get(new URL(MODEL_URL));
    expect(server.calls).toHaveLength(1);
    await remote.idle();
  });

  it("revalidation after 10 min: conditional request, 304 keeps the version; new content → new version", async () => {
    let body: Uint8Array = BODY;
    let notModified = true;
    const server = fakeServer((_, headers) =>
      headers["if-none-match"] === '"v1"' && notModified ? new Response(null, { status: 304 }) : glbResponse(body, { etag: '"v1"' }),
    );
    const remote = cache(server);
    const first = await remote.get(new URL(MODEL_URL));
    clock += 10 * 60 * 1000 + 1;
    const second = await remote.get(new URL(MODEL_URL));
    expect(server.calls[1]?.headers["if-none-match"]).toBe('"v1"');
    expect(second.ok && first.ok && second.model.version === first.model.version).toBe(true);

    notModified = false;
    body = glbWithNodes([{ name: "Upper", mesh: 0 }, { name: "Laces", mesh: 1 }]);
    clock += 10 * 60 * 1000 + 1;
    const third = await remote.get(new URL(MODEL_URL));
    expect(third.ok && first.ok && third.model.version !== first.model.version).toBe(true);
    await remote.idle();
  });

  it("revalidation error → the existing model with a warning", async () => {
    let fail = false;
    const server = fakeServer(() => (fail ? new Response("down", { status: 503 }) : glbResponse(BODY)));
    const remote = cache(server);
    await remote.get(new URL(MODEL_URL));
    fail = true;
    clock += 11 * 60 * 1000;
    expect((await remote.get(new URL(MODEL_URL))).ok).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/revalidation failed.*HTTP 503/));
    await remote.idle();
  });

  it("the disk cache survives a process restart (a new instance does not fetch again)", async () => {
    const server = fakeServer(() => glbResponse(BODY));
    const first = cache(server);
    await first.get(new URL(MODEL_URL));
    await first.idle();
    expect((await readdir(dir)).some((name) => name.endsWith(".glb"))).toBe(true);

    const restarted = cache(server);
    const result = await restarted.get(new URL(MODEL_URL));
    expect(result.ok).toBe(true);
    expect(server.calls).toHaveLength(1);
    expect(result.ok && result.available()).toEqual(["br", "gzip"]);
  });

  it("size limit: declared and streamed without Content-Length", async () => {
    const limits = { maxBytes: 1000 };
    const declared = await cache(fakeServer(() => glbResponse(BODY, { "content-length": String(BODY.byteLength) })), { limits }).get(
      new URL(MODEL_URL),
    );
    expect(declared).toMatchObject({ ok: false, error: expect.stringMatching(/larger than 1000/) });

    const streamed = await cache(
      fakeServer(() => new Response(new ReadableStream({ start: (controller) => (controller.enqueue(BODY), controller.close()) }))),
      { limits },
    ).get(new URL(MODEL_URL));
    expect(streamed).toMatchObject({ ok: false, error: expect.stringMatching(/larger than 1000/) });
  });

  it("fetch timeout", async () => {
    const server = fakeServer(
      (_, __) =>
        new Promise<Response>((_resolve, reject) => {
          setTimeout(() => reject(new DOMException("The operation timed out.", "TimeoutError")), 30);
        }),
    );
    const result = await cache(server, { limits: { timeoutMs: 10 } }).get(new URL(MODEL_URL));
    expect(result).toMatchObject({ ok: false, error: "timed out" });
  });

  it("a non-GLB file, an unsupported extension and an HTTP error → error without caching", async () => {
    const text = await cache(fakeServer(() => new Response("<html>Not a model</html>"))).get(new URL(MODEL_URL));
    expect(text).toMatchObject({ ok: false, error: expect.stringMatching(/not a GLB|too small/) });

    const ktx = glbWithNodes([{ name: "Upper", mesh: 0 }], { extensionsRequired: ["KHR_texture_basisu"] });
    expect(await cache(fakeServer(() => glbResponse(ktx))).get(new URL(MODEL_URL))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/KHR_texture_basisu/),
    });

    expect(await cache(fakeServer(() => new Response("nope", { status: 404 }))).get(new URL(MODEL_URL))).toMatchObject({
      ok: false,
      error: "HTTP 404",
    });
    expect(await readdir(dir).catch(() => [])).toEqual([]);
  });

  it("redirects: allowed ones are followed, to a disallowed URL (http, internal network) — error", async () => {
    const ok = fakeServer((url) =>
      url === MODEL_URL ? new Response(null, { status: 302, headers: { location: "/v2/shoe.glb" } }) : glbResponse(BODY),
    );
    const followed = await cache(ok).get(new URL(MODEL_URL));
    expect(followed.ok).toBe(true);
    expect(ok.calls.map((call) => call.url)).toEqual([MODEL_URL, "https://cdn.example.com/v2/shoe.glb"]);

    const internal = fakeServer(() => new Response(null, { status: 301, headers: { location: "http://169.254.169.254/latest" } }));
    expect(await cache(internal).get(new URL("https://cdn.example.com/other.glb"))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not allowed/),
    });
    expect(internal.calls).toHaveLength(1);
  });

  it("does not fetch a URL that validation does not allow", async () => {
    const server = fakeServer(() => glbResponse(BODY));
    expect(await cache(server).get(new URL("http://10.0.0.1/shoe.glb"))).toMatchObject({ ok: false });
    expect(server.calls).toHaveLength(0);
  });
});
