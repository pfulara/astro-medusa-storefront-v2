import { expect, test } from "@playwright/test";
import { LOCAL_MODELS_SKIP_REASON, localModelsAvailable } from "../../tests/local-models";

/**
 * Stage 13: GLB files are available only through the signed endpoint URL
 * `/api/models/…`, issued by the server when rendering the product page.
 */

async function signedModelUrl(page: import("@playwright/test").Page): Promise<string> {
  await page.goto("/products/urban-runner");
  const src = await page.locator("[data-model-viewer]").first().getAttribute("data-model-src");
  expect(src).toMatch(/^\/api\/models\/urban-runner\.glb\?e=\d+&s=[\w-]{43}$/);
  return src ?? "";
}

test("the old public model URL does not exist, an unsigned endpoint URL is rejected", async ({ request }) => {
  expect((await request.get("/models/sneakers/urban-runner.glb")).status()).toBe(404);
  expect((await request.get("/api/models/urban-runner.glb")).status()).toBe(403);
  expect((await request.get("/api/models/unknown.glb?e=1&s=x")).status()).toBe(404);
});

test("the signed URL from the product page returns the GLB with cache and security headers", async ({ page, request }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  const src = await signedModelUrl(page);
  // `identity` — raw file, `Content-Length` = GLB size.
  const response = await request.get(src, { headers: { "accept-encoding": "identity" } });
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers["content-type"]).toBe("model/gltf-binary");
  expect(headers["content-encoding"]).toBeUndefined();
  expect(headers["vary"]).toBe("Accept-Encoding");
  expect(headers["cache-control"]).toMatch(/^private, max-age=\d+$/);
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
  const body = await response.body();
  expect(body.subarray(0, 4).toString("latin1")).toBe("glTF");
  expect(String(body.byteLength)).toBe(headers["content-length"]);

  const etag = headers["etag"] ?? "";
  expect((await request.get(src, { headers: { "accept-encoding": "identity", "if-none-match": etag } })).status()).toBe(304);
});

test("stage 14: brotli/gzip variant per Accept-Encoding, identical to the GLB after decompression", async ({ page, request }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  const src = await signedModelUrl(page);
  const raw = await (await request.get(src, { headers: { "accept-encoding": "identity" } })).body();
  for (const [accept, encoding, suffix] of [["br", "br", "-br"], ["br;q=0, gzip", "gzip", "-gz"]] as const) {
    const response = await request.get(src, { headers: { "accept-encoding": accept } });
    const headers = response.headers();
    // `npm run test:e2e` builds via `npm run build`, so prebuild generated the variants.
    expect(headers["content-encoding"], accept).toBe(encoding);
    expect(headers["vary"], accept).toBe("Accept-Encoding");
    expect(headers["etag"], accept).toMatch(new RegExp(`${suffix}"$`));
    expect(Number(headers["content-length"]), accept).toBeLessThan(raw.byteLength);
    // The Playwright client decompresses the content.
    expect((await response.body()).equals(raw), accept).toBe(true);
    expect((await request.get(src, { headers: { "accept-encoding": accept, "if-none-match": headers["etag"] ?? "" } })).status(), accept).toBe(304);
  }
});

test("the signed URL does not work from a foreign origin or after changing parameters", async ({ page, request }) => {
  const src = await signedModelUrl(page);
  expect((await request.get(src, { headers: { "sec-fetch-site": "cross-site" } })).status()).toBe(403);

  const url = new URL(src, "http://local.test");
  url.searchParams.set("e", String(Number(url.searchParams.get("e")) + 3600));
  expect((await request.get(`${url.pathname}${url.search}`)).status()).toBe(403);
  expect((await request.get(src.replace("urban-runner.glb", "night-shift.glb"))).status()).toBe(403);
});
