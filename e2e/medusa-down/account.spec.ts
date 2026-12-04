import { expect, test } from "@playwright/test";

/**
 * Customer account in `medusa` mode with an unreachable backend (stage 17): the login
 * form is active, and a failure gives an explicit error — never a fallback to mocks
 * or a fake login.
 */

test("login with Medusa unavailable → backend message, no session", async ({ page }) => {
  await page.goto("/account/login");
  await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Password").fill("correct-horse");
  const [response] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/account/login") && r.request().method() === "POST"), page.getByRole("button", { name: "Sign in" }).click()]);
  expect(response.status()).toBe(503);
  await expect(page.getByRole("alert")).toContainText("not responding");
  // The email stays in the form, the password never does.
  await expect(page.getByLabel("Email")).toHaveValue("ada@example.com");
  await expect(page.getByLabel("Password")).toHaveValue("");
  expect((await page.context().cookies()).some((cookie) => cookie.name === "forme_customer")).toBe(false);
});

test("account with a session while Medusa is unavailable → 502 error state, no redirect or mock data", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "forme_customer", value: "e2e.token.value", url: baseURL ?? "" }]);
  const response = await page.goto("/account/orders");
  expect(response?.status()).toBe(502);
  await expect(page).toHaveURL(/\/account\/orders$/);
  await expect(page.getByText("We couldn't load your orders")).toBeVisible();
  await expect(page.getByRole("link", { name: "Account (signed in)" })).toBeVisible();
});

test("checkout with a customer session keeps working when account data cannot be fetched", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "forme_customer", value: "e2e.token.value", url: baseURL ?? "" }]);
  const response = await page.goto("/checkout");
  expect(response?.status()).toBe(200);
  await expect(page.locator("script[data-checkout-prefill]")).toHaveCount(0);
});
