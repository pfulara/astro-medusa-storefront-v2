import { expect, test } from "@playwright/test";

/**
 * `medusa` mode with an unreachable backend (both envs set — see
 * playwright.config.ts). The app MUST show an error and MUST NOT show mock data
 * (no automatic fallback to mocks). Mock product names must not appear on any page.
 */

const MOCK_PRODUCT_NAMES = /Urban Runner|Velocity Knit|Court Classic|Care Kit/;

test("catalog pages show an error state with a 5xx status, no mock data", async ({ page }) => {
  for (const path of ["/", "/explore", "/products/urban-runner", "/collections/new-arrivals"]) {
    const response = await page.goto(path);
    const status = response?.status() ?? 0;
    expect(status, path).toBeGreaterThanOrEqual(500);
    await expect(page.locator("body"), path).not.toContainText(MOCK_PRODUCT_NAMES);
    await expect(page.getByText(/can.t load|couldn.t load|unavailable|error/i).first(), path).toBeVisible();
  }
});

test("cart: backend error → error state with retry, not an empty mock cart", async ({ page, context, baseURL }) => {
  // An existing Medusa cart (cookie with the id) — reading requires the backend, which is unavailable.
  // Without the cookie the cart is simply empty and the backend is not queried.
  await context.addCookies([{ name: "forme_cart", value: "cart_01E2ETEST", url: baseURL ?? "" }]);
  await page.goto("/cart");
  await expect(page.locator("[data-cart-state='error']")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-cart-retry]")).toBeVisible();
  await expect(page.locator("[data-cart-state='empty']")).toBeHidden();
});

test("checkout: backend error → error state, no form", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "forme_cart", value: "cart_01E2ETEST", url: baseURL ?? "" }]);
  await page.goto("/checkout");
  await expect(page.locator("[data-checkout-state='error']")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-checkout-retry]")).toBeVisible();
  await expect(page.locator("[data-checkout-state='ready']")).toBeHidden();
});

// Adding a line item validates the product through the Medusa catalog — with an unreachable backend
// that is `backend_unavailable` (503), never a result from mock data.
test("cart API in medusa mode returns a 5xx error, not a result from mock data", async ({ request }) => {
  const response = await request.post("/api/cart", {
    data: { action: "add", productId: "prod_urban_runner", variantId: "variant_x", quantity: 1 },
  });
  expect(response.status()).toBeGreaterThanOrEqual(500);
  const body = await response.json();
  expect(body.ok).toBe(false);
  expect(JSON.stringify(body)).not.toMatch(/127\.0\.0\.1:9|pk_e2e_test/);
});

test("order confirmation without the placed-order cookie → 404 (without querying the backend)", async ({ request }) => {
  const response = await request.get("/order/confirmed/order_01SOMEONEELSE");
  expect(response.status()).toBe(404);
  expect(await response.text()).toMatch(/couldn&#39;t find this order|couldn't find this order/);
});
