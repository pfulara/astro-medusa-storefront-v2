import { expect, test } from "@playwright/test";
import { LOCAL_MODELS_SKIP_REASON, localModelsAvailable } from "../../tests/local-models";

/** Edge cases in `mock` mode (stage 12, scenarios 7–8). */

test("empty cart and empty checkout show an empty state with a way back", async ({ page }) => {
  await page.goto("/cart");
  const empty = page.locator("[data-cart-state='empty']");
  await expect(empty).toBeVisible();
  await expect(empty.getByRole("link").first()).toBeVisible();

  await page.goto("/checkout");
  await expect(page.locator("[data-checkout-state='empty']")).toBeVisible();
  await expect(page.locator("[data-details-form]")).toBeHidden();
});

test("product without a 3D model: gallery only, no 3D toggle and no Three.js", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });
  await page.goto("/products/care-kit");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: "3D view" })).toHaveCount(0);
  await expect(page.locator("[data-model-viewer]")).toHaveCount(0);
  await expect(page.locator("[data-customizer-open]")).toHaveCount(0);
  // A product with a single variant needs no selection — it can be added right away.
  await expect(page.locator("[data-add-to-bag]")).toBeEnabled();
  expect(scripts.filter((url) => /\/_astro\/viewer\.[\w-]+\.js$/.test(url))).toEqual([]);
});

test("Three.js and the GLB model load only after opening the 3D view", async ({ page }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/products/urban-runner");
  await page.waitForLoadState("networkidle");
  expect(requests.some((url) => url.includes(".glb"))).toBe(false);
  expect(requests.some((url) => /\/_astro\/viewer\.[\w-]+\.js$/.test(url))).toBe(false);

  await page.getByRole("tab", { name: "3D view" }).click();
  await expect(page.locator("[data-model-viewer]").first()).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  // Stage 13: the model only via the signed endpoint URL.
  expect(requests.some((url) => /\/api\/models\/urban-runner\.glb\?e=\d+&s=[\w-]{43}$/.test(url))).toBe(true);
});

test("unknown product and unknown collection return 404", async ({ page }) => {
  for (const path of ["/products/does-not-exist", "/collections/does-not-exist", "/no-such-page"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});

test("non-canonical catalog parameters redirect to the canonical form", async ({ page }) => {
  const response = await page.request.get("/explore?category=retro&category=LIFESTYLE&unknown=1", { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(decodeURIComponent(response.headers()["location"] ?? "")).toBe("/explore?category=lifestyle,retro");

  // Page out of range → the last existing page.
  await page.goto("/explore?page=999");
  await expect(page).toHaveURL(/\/explore\?page=\d+$/);
  expect(new URL(page.url()).searchParams.get("page")).not.toBe("999");
});

test.describe("API — invalid input", () => {
  test("cart: no JSON → 415/400, unknown action → 400, nonexistent variant → 4xx", async ({ request }) => {
    const notJson = await request.post("/api/cart", { data: "action=retrieve", headers: { "content-type": "text/plain" } });
    expect([400, 415]).toContain(notJson.status());

    const badAction = await request.post("/api/cart", { data: { action: "complete" } });
    expect(badAction.status()).toBe(400);
    expect((await badAction.json()).ok).toBe(false);

    const badVariant = await request.post("/api/cart", {
      data: { action: "add", token: null, productId: "prod_x", variantId: "variant_x", quantity: 1 },
    });
    expect(badVariant.status()).toBeGreaterThanOrEqual(400);
    expect(badVariant.status()).toBeLessThan(500);

    const badQuantity = await request.post("/api/cart", {
      data: { action: "add", token: null, productId: "prod_x", variantId: "variant_x", quantity: -3 },
    });
    expect(badQuantity.status()).toBe(400);
  });

  test("checkout: actions outside the protocol (e.g. complete/payment) are rejected", async ({ request }) => {
    for (const action of ["complete", "place-order", "create-payment-session"]) {
      const response = await request.post("/api/checkout", { data: { action } });
      expect(response.status(), action).toBe(400);
    }
  });

  test("checkout: mock mode does not place orders (place-order → 503), no confirmation page", async ({ request }) => {
    const response = await request.post("/api/checkout", { data: { action: "place-order", paymentProviderId: "pp_system_default" } });
    expect(response.status()).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "not_configured" } });
    expect((await request.get("/order/confirmed/order_1")).status()).toBe(404);
  });

  test("error response does not expose stack traces or envs", async ({ request }) => {
    const response = await request.post("/api/cart", { data: { action: "add", quantity: "x" } });
    const text = await response.text();
    expect(text).not.toMatch(/at \w+ \(|node_modules|BACKEND_URL|PUBLISHABLE_KEY/);
  });
});

test.describe("SEO i HTTP", () => {
  test("without a configured `site` there is no canonical/og:url pointing to localhost", async ({ page }) => {
    for (const path of ["/", "/explore", "/products/urban-runner"]) {
      await page.goto(path);
      await expect(page.locator('link[rel="canonical"]'), path).toHaveCount(0);
      await expect(page.locator('meta[property="og:url"]'), path).toHaveCount(0);
      const html = await page.content();
      expect(html, path).not.toMatch(/content="https?:\/\/localhost/);
    }
  });

  test("product pages have a unique title and description", async ({ page }) => {
    const seen = new Map<string, string>();
    for (const handle of ["urban-runner", "velocity-knit", "court-classic", "care-kit"]) {
      await page.goto(`/products/${handle}`);
      const title = await page.title();
      const description = (await page.locator('meta[name="description"]').getAttribute("content")) ?? "";
      expect(description.length).toBeGreaterThan(20);
      for (const value of [title, description]) {
        expect(seen.has(value), `${handle} duplicates ${seen.get(value)}`).toBe(false);
        seen.set(value, handle);
      }
    }
  });

  test("API: methods other than POST → 405 with an Allow header", async ({ request }) => {
    for (const path of ["/api/cart", "/api/checkout"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(405);
      expect(response.headers()["allow"]).toBe("POST");
    }
  });
});
