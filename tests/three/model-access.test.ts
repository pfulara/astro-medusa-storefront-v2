import { describe, expect, it, vi } from "vitest";
import {
  handleModelRequest,
  MODEL_URL_WINDOW_SECONDS,
  modelUrlExpiry,
  negotiateModelEncoding,
  signModelUrl,
  verifyModelSignature,
  type ModelEncoding,
  type ModelRequestDeps,
} from "@/lib/three/model-access";
import { modelFileFromSrc } from "@/lib/three/model-files";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";
const OTHER_SECRET = "another-secret-0123456789-abcdefghijklm";
const HOUR = MODEL_URL_WINDOW_SECONDS;
/** 2026-12-02 10:15:00 UTC — 15 min after the start of the window. */
const NOW = 1_796_206_500;
const SRC = "/models/sneakers/urban-runner.glb";
const FILE_BYTES = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3, 4]);

function signedUrl(src = SRC, now = NOW, secret = SECRET): URL {
  const path = signModelUrl(src, secret, now);
  if (path === null) throw new Error(`cannot sign ${src}`);
  return new URL(path, "http://shop.test");
}

function deps(overrides: Partial<ModelRequestDeps> = {}): ModelRequestDeps {
  return {
    secret: SECRET,
    nowSeconds: NOW,
    lookup: (file) => (file === "urban-runner.glb" || file === "night-shift.v2.glb" ? { version: 1, bytes: FILE_BYTES.byteLength } : null),
    read: async (file) => (file === "urban-runner.glb" ? new Uint8Array(FILE_BYTES) : null),
    report: vi.fn<(file: string, reason: string) => void>(),
    ...overrides,
  };
}

function request(url: URL, init: { method?: string; headers?: Record<string, string>; file?: string } = {}) {
  return {
    method: init.method ?? "GET",
    file: init.file ?? decodeURIComponent(url.pathname.split("/").pop() ?? ""),
    url,
    headers: new Headers(init.headers),
  };
}

describe("modelFileFromSrc", () => {
  it("logical src → file name; other formats → null", () => {
    expect(modelFileFromSrc(SRC)).toBe("urban-runner.glb");
    expect(modelFileFromSrc("/models/sneakers/urban-runner.v2.glb")).toBe("urban-runner.v2.glb");
    for (const src of ["/models/urban-runner.glb", "/models/sneakers/../secret.glb", "/models/sneakers/a/b.glb", "/models/sneakers/X.glb", "/models/sneakers/x.glb.br"]) {
      expect(modelFileFromSrc(src), src).toBeNull();
    }
  });
});

describe("signModelUrl / verifyModelSignature", () => {
  it("endpoint URL with an expiry at the end of the next full window (1–2 h)", () => {
    const url = signedUrl();
    expect(url.pathname).toBe("/api/models/urban-runner.glb");
    const expires = Number(url.searchParams.get("e"));
    expect(expires).toBe(modelUrlExpiry(NOW));
    expect(expires % HOUR).toBe(0);
    expect(expires - NOW).toBeGreaterThan(HOUR);
    expect(expires - NOW).toBeLessThanOrEqual(2 * HOUR);
    expect(url.searchParams.get("s")).toMatch(/^[\w-]{43}$/);
  });

  it("the same URL within a window (browser cache), a different one after it changes", () => {
    const windowStart = Math.floor(NOW / HOUR) * HOUR;
    expect(signedUrl(SRC, windowStart).href).toBe(signedUrl(SRC, windowStart + HOUR - 1).href);
    expect(signedUrl(SRC, windowStart + HOUR).href).not.toBe(signedUrl(SRC, windowStart).href);
  });

  it("an invalid src gets no signature", () => {
    expect(signModelUrl("/models/other/x.glb", SECRET, NOW)).toBeNull();
  });

  it("verifies the signature, file, secret and time", () => {
    const url = signedUrl();
    const e = url.searchParams.get("e");
    const s = url.searchParams.get("s");
    expect(verifyModelSignature("urban-runner.glb", e, s, SECRET, NOW)).toEqual({ ok: true, expires: Number(e) });
    // The URL is valid until the last second before `expires`.
    expect(verifyModelSignature("urban-runner.glb", e, s, SECRET, Number(e) - 1).ok).toBe(true);
    expect(verifyModelSignature("urban-runner.glb", e, s, SECRET, Number(e))).toEqual({ ok: false, reason: "expired" });
    expect(verifyModelSignature("night-shift.glb", e, s, SECRET, NOW)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyModelSignature("urban-runner.glb", e, s, OTHER_SECRET, NOW)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyModelSignature("urban-runner.glb", String(Number(e) + HOUR), s, SECRET, NOW)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("missing or malformed parameters", () => {
    const s = signedUrl().searchParams.get("s");
    expect(verifyModelSignature("urban-runner.glb", null, s, SECRET, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(verifyModelSignature("urban-runner.glb", "1", null, SECRET, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(verifyModelSignature("urban-runner.glb", "-5", s, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyModelSignature("urban-runner.glb", "1e12", s, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyModelSignature("urban-runner.glb", String(modelUrlExpiry(NOW)), "abc", SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
  });

  it("a genuine signature with a date later than the server issues is rejected", () => {
    // A URL issued “in the future” (e.g. with the server clock set back).
    const future = signedUrl(SRC, NOW + 10 * HOUR);
    expect(
      verifyModelSignature("urban-runner.glb", future.searchParams.get("e"), future.searchParams.get("s"), SECRET, NOW),
    ).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("handleModelRequest", () => {
  it("200: GLB file with cache and security headers", async () => {
    const response = await handleModelRequest(request(signedUrl()), deps());
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(FILE_BYTES);
    const headers = Object.fromEntries(response.headers);
    expect(headers).toMatchObject({
      "content-type": "model/gltf-binary",
      "content-length": String(FILE_BYTES.byteLength),
      etag: `"urban-runner.glb-v1-${FILE_BYTES.byteLength}"`,
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "x-robots-tag": "noindex",
    });
    expect(headers["cache-control"]).toBe(`private, max-age=${HOUR}`);
  });

  it("max-age does not exceed the time until the URL expires", async () => {
    const url = signedUrl();
    const expires = Number(url.searchParams.get("e"));
    const response = await handleModelRequest(request(url), deps({ nowSeconds: expires - 120 }));
    expect(response.headers.get("cache-control")).toBe("private, max-age=120");
  });

  it("HEAD: headers without a body; same-origin and same-site pass", async () => {
    const head = await handleModelRequest(request(signedUrl(), { method: "HEAD", headers: { "sec-fetch-site": "same-origin" } }), deps());
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(FILE_BYTES.byteLength));
    expect(await head.text()).toBe("");
    const sameSite = await handleModelRequest(request(signedUrl(), { headers: { "sec-fetch-site": "same-site" } }), deps());
    expect(sameSite.status).toBe(200);
  });

  it("304 for a matching If-None-Match (without reading the file)", async () => {
    const read = vi.fn(async () => new Uint8Array(FILE_BYTES));
    const etag = `"urban-runner.glb-v1-${FILE_BYTES.byteLength}"`;
    for (const value of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const response = await handleModelRequest(request(signedUrl(), { headers: { "if-none-match": value } }), deps({ read }));
      expect(response.status, value).toBe(304);
      expect(response.headers.get("etag")).toBe(etag);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("403: missing signature, bad signature, signature of another file, expired URL, cross-site request", async () => {
    const valid = signedUrl();
    const unsigned = new URL("/api/models/urban-runner.glb", valid);
    const tampered = new URL(valid);
    tampered.searchParams.set("s", "A".repeat(43));
    const otherFile = signedUrl("/models/sneakers/night-shift.v2.glb");
    const forOther = new URL(`/api/models/urban-runner.glb${otherFile.search}`, valid);
    const expiredAt = Number(valid.searchParams.get("e"));

    const cases: [string, Response, string][] = [
      ["unsigned", await handleModelRequest(request(unsigned), deps()), "missing"],
      ["tampered", await handleModelRequest(request(tampered), deps()), "bad_signature"],
      ["other file", await handleModelRequest(request(forOther), deps()), "bad_signature"],
      ["expired", await handleModelRequest(request(valid), deps({ nowSeconds: expiredAt })), "expired"],
      ["cross-site", await handleModelRequest(request(valid, { headers: { "sec-fetch-site": "cross-site" } }), deps()), "cross_site"],
    ];
    for (const [name, response] of cases) {
      expect(response.status, name).toBe(403);
      expect(response.headers.get("cache-control"), name).toBe("no-store");
    }
    expect(await cases[3]?.[1].text()).toBe("This link has expired.");

    const report = vi.fn();
    await handleModelRequest(request(tampered), deps({ report }));
    expect(report).toHaveBeenCalledWith("urban-runner.glb", "bad_signature");
    // The report does not contain signature parameters.
    expect(JSON.stringify(report.mock.calls)).not.toContain(tampered.searchParams.get("s"));
  });

  it("404: file outside the manifest, disallowed name, file missing on disk", async () => {
    const valid = signedUrl();
    for (const file of ["unknown.glb", "../urban-runner.glb", "..%2Furban-runner.glb", "%2e%2e", "urban-runner.glb.br", "", undefined]) {
      const response = await handleModelRequest({ ...request(valid), file }, deps());
      expect(response.status, String(file)).toBe(404);
    }
    const lookup = vi.fn(() => null);
    await handleModelRequest({ ...request(valid), file: "../../etc/passwd" }, deps({ lookup }));
    expect(lookup).not.toHaveBeenCalled();

    // The manifest knows the file but it is not on disk (deployment error) → 404 and a report.
    const missing = signedUrl("/models/sneakers/night-shift.v2.glb");
    const report = vi.fn();
    const response = await handleModelRequest(request(missing), deps({ report }));
    expect(response.status).toBe(404);
    expect(report).toHaveBeenCalledWith("night-shift.v2.glb", "file_missing");
  });

  it("405 for methods other than GET/HEAD", async () => {
    const response = await handleModelRequest(request(signedUrl(), { method: "POST" }), deps());
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("negotiateModelEncoding", () => {
  const both = ["br", "gzip"] as const;
  it.each<[string | null, readonly ("br" | "gzip")[], ModelEncoding]>([
    [null, both, "identity"],
    ["", both, "identity"],
    ["identity", both, "identity"],
    ["br", both, "br"],
    ["gzip, deflate, br, zstd", both, "br"],
    ["gzip", both, "gzip"],
    ["x-gzip", both, "gzip"],
    ["br;q=0, gzip", both, "gzip"],
    ["BR;Q=0.5, gzip;q=0.8", both, "gzip"],
    ["br;q=0.5, identity;q=0.9", both, "identity"],
    ["*", both, "br"],
    ["*;q=0, gzip", both, "gzip"],
    ["br, gzip", ["gzip"], "gzip"],
    ["br", [], "identity"],
    ["deflate", both, "identity"],
    ["br;q=0, gzip;q=0", both, "identity"],
    // The client excludes everything — the raw file instead of 406.
    ["identity;q=0", [], "identity"],
    ["br;q=abc", both, "br"],
  ])("%j (available: %j) → %s", (header, available, expected) => {
    expect(negotiateModelEncoding(header, available)).toBe(expected);
  });
});

describe("handleModelRequest — transfer encoding", () => {
  const VARIANTS: Record<ModelEncoding, Uint8Array> = {
    identity: FILE_BYTES,
    br: new Uint8Array([0xb0, 1, 2]),
    gzip: new Uint8Array([0x1f, 0x8b, 1, 2, 3]),
  };
  const etagFor = (suffix: string) => `"urban-runner.glb-v1-${FILE_BYTES.byteLength}${suffix}"`;
  const encodedDeps = (overrides: Partial<ModelRequestDeps> = {}) =>
    deps({
      precompressed: async () => ["br", "gzip"],
      read: async (file, encoding) => (file === "urban-runner.glb" ? new Uint8Array(VARIANTS[encoding]) : null),
      ...overrides,
    });

  it.each<[string, Record<string, string>, ModelEncoding, string]>([
    ["br", { "accept-encoding": "gzip, deflate, br" }, "br", "-br"],
    ["gzip", { "accept-encoding": "gzip" }, "gzip", "-gz"],
    ["br;q=0, gzip", { "accept-encoding": "br;q=0, gzip" }, "gzip", "-gz"],
    ["identity", { "accept-encoding": "identity" }, "identity", ""],
    ["no header", {}, "identity", ""],
  ])("%s → %s variant with headers", async (_name, headers, encoding, suffix) => {
    const response = await handleModelRequest(request(signedUrl(), { headers }), encodedDeps());
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VARIANTS[encoding]);
    expect(response.headers.get("content-encoding")).toBe(encoding === "identity" ? null : encoding);
    expect(response.headers.get("content-length")).toBe(String(VARIANTS[encoding].byteLength));
    expect(response.headers.get("content-type")).toBe("model/gltf-binary");
    expect(response.headers.get("etag")).toBe(etagFor(suffix));
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
  });

  it("304 for each variant only with its own ETag (without reading the file)", async () => {
    for (const [accept, suffix] of [["br", "-br"], ["gzip", "-gz"], ["identity", ""]] as const) {
      const read = vi.fn(async () => new Uint8Array(FILE_BYTES));
      const headers = { "accept-encoding": accept, "if-none-match": etagFor(suffix) };
      const response = await handleModelRequest(request(signedUrl(), { headers }), encodedDeps({ read }));
      expect(response.status, accept).toBe(304);
      expect(response.headers.get("etag"), accept).toBe(etagFor(suffix));
      expect(response.headers.get("vary"), accept).toBe("Accept-Encoding");
      expect(read, accept).not.toHaveBeenCalled();
    }
    // The raw variant's ETag does not match the brotli response — the client gets the full body.
    const mismatch = await handleModelRequest(
      request(signedUrl(), { headers: { "accept-encoding": "br", "if-none-match": etagFor("") } }),
      encodedDeps(),
    );
    expect(mismatch.status).toBe(200);
    expect(mismatch.headers.get("content-encoding")).toBe("br");
  });

  it("HEAD: length and encoding of the chosen variant, without a body", async () => {
    const response = await handleModelRequest(request(signedUrl(), { method: "HEAD", headers: { "accept-encoding": "br" } }), encodedDeps());
    expect(response.headers.get("content-encoding")).toBe("br");
    expect(response.headers.get("content-length")).toBe(String(VARIANTS.br.byteLength));
    expect(await response.text()).toBe("");
  });

  it("no precompressed variants → raw file", async () => {
    const response = await handleModelRequest(request(signedUrl(), { headers: { "accept-encoding": "br, gzip" } }), encodedDeps({ precompressed: async () => [] }));
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(FILE_BYTES);
  });

  it("a variant disappears between the check and the read → raw file with the raw ETag", async () => {
    const read = vi.fn(async (_file: string, encoding: ModelEncoding) => (encoding === "identity" ? new Uint8Array(FILE_BYTES) : null));
    const response = await handleModelRequest(request(signedUrl(), { headers: { "accept-encoding": "br" } }), encodedDeps({ read }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("etag")).toBe(etagFor(""));
    expect(read.mock.calls.map(([, encoding]) => encoding)).toEqual(["br", "identity"]);
  });
});
