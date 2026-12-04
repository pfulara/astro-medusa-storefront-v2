import { expect, test } from "@playwright/test";

/**
 * Customer account in mock mode (stage 17): the account icon and the login page are visible,
 * but there is no login or dashboard — the page says accounts require Medusa.
 */

test("account icon in the header leads to the login page with a note about Medusa", async ({ page }) => {
  await page.goto("/");
  const icon = page.getByRole("link", { name: "Sign in" });
  await expect(icon).toBeVisible();
  await icon.click();
  await expect(page).toHaveURL(/\/account\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Customer accounts need the Medusa backend.")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeDisabled();
  await expect(page.getByLabel("Password")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
});

test("login page is private: noindex and no-store", async ({ page }) => {
  const response = await page.goto("/account/login");
  expect(response?.headers()["cache-control"]).toBe("private, no-store");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("account pages redirect to login with the next parameter", async ({ page }) => {
  for (const [path, expected] of [
    ["/account", "/account/login"],
    ["/account/orders?page=2", "/account/login?next=%2Faccount%2Forders%3Fpage%3D2"],
    ["/account/orders/order_123", "/account/login?next=%2Faccount%2Forders%2Forder_123"],
    ["/account/returns", "/account/login?next=%2Faccount%2Freturns"],
    ["/account/profile", "/account/login?next=%2Faccount%2Fprofile"],
    ["/account/addresses", "/account/login?next=%2Faccount%2Faddresses"],
    ["/account/register", "/account/login"],
  ]) {
    await page.goto(path);
    expect(new URL(page.url()).pathname + new URL(page.url()).search, path).toBe(expected);
  }
});

/** Headers of a form submitted from the same origin — as the browser does. */
const SAME_ORIGIN = { "sec-fetch-site": "same-origin" };

test("submitting the login form in mock mode → 503 and a message, no session", async ({ request }) => {
  const response = await request.post("/account/login", {
    form: { email: "ada@example.com", password: "whatever-123" },
    headers: SAME_ORIGIN,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(503);
  expect(response.headers()["set-cookie"] ?? "").not.toContain("forme_customer");
});

test("form POST from a foreign origin is rejected (checkOrigin, CSRF protection)", async ({ request }) => {
  const response = await request.post("/account/logout", {
    form: {},
    headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
});

test("sign-out (same-origin POST) clears the session and cart cookies", async ({ request }) => {
  const response = await request.post("/account/logout", { form: {}, headers: SAME_ORIGIN, maxRedirects: 0 });
  expect(response.status()).toBe(303);
  expect(response.headers()["location"]).toBe("/");
  const cookies = response.headersArray().filter((header) => header.name.toLowerCase() === "set-cookie").map((header) => header.value).join("\n");
  expect(cookies).toMatch(/forme_customer=[^;]*; Path=\/; Expires=Thu, 01 Jan 1970/);
  expect(cookies).toMatch(/forme_cart=[^;]*; Path=\/; Expires=Thu, 01 Jan 1970/);
});
