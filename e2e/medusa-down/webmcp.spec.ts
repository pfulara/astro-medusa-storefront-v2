import { expect, test, type Page } from "@playwright/test";
import { callTool, stubCheckout, toolNames, WEBMCP_LAUNCH } from "../webmcp";

/**
 * WebMCP in `medusa` mode. With an unreachable backend the tools return errors, never
 * demo data. The order confirmation dialog runs on stubbed `/api/checkout` responses,
 * because a running Medusa is not required for the tests.
 */

test.use({ launchOptions: WEBMCP_LAUNCH });

test("backend unavailable → tool errors, no demo data", async ({ page }) => {
  await page.goto("/");
  for (const [name, input] of [["search_products", {}], ["get_product", { handle: "urban-runner" }]] as const) {
    const output = await callTool(page, name, input);
    expect(output.ok).toBe(false);
    expect(JSON.stringify(output)).not.toMatch(/Urban Runner|127\.0\.0\.1|pk_e2e/);
  }
});

const request = (page: Page, expected_total = "PLN 444.00", abortAfter?: number) =>
  callTool(page, "request_order_confirmation", { expected_total }, abortAfter);

test("order: only the user's click places it, exactly once", async ({ page }) => {
  const { state, dialog, confirm, cancel } = await stubCheckout(page);
  const result = request(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Velocity Knit");
  await expect(dialog).toContainText("Prosta 1");
  await expect(dialog).toContainText("Manual payment");
  await expect(dialog).toContainText("444.00");
  await expect(cancel).toBeFocused();

  // A script on the page cannot confirm on the user's behalf.
  await confirm.evaluate((button: HTMLButtonElement) => button.click());
  await page.waitForTimeout(100);
  expect(state.orders).toBe(0);
  expect(await callTool(page, "open_page", { page: "home" })).toMatchObject({ ok: false, error: { code: "awaiting_user" } });

  await confirm.dblclick();
  expect(await result).toMatchObject({ ok: true, status: "placed", order_number: "#7" });
  await expect(page).toHaveURL(/\/order\/confirmed\/order_1$/);
  expect(state.orders).toBe(1);
});

test("declining (button, Esc) and an agent giving up place no order", async ({ page }) => {
  const { state, dialog, cancel } = await stubCheckout(page);
  const declined = request(page);
  await cancel.click();
  expect(await declined).toMatchObject({ ok: true, status: "declined" });
  const escaped = request(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await escaped).toMatchObject({ ok: true, status: "declined" });

  await request(page, "PLN 444.00", 200);
  await expect(dialog).toBeHidden();
  expect(state.orders).toBe(0);
  // The page is usable again.
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: true, step: "ready" });
});

test("asking again right after a refusal opens a new dialog that waits for the user", async ({ page }) => {
  const { state, dialog, confirm, cancel } = await stubCheckout(page);
  // Both requests in one script: no pause in which the `close` event of the first dialog could pass.
  const results = page.evaluate(async () => {
    const context = Reflect.get(document, "modelContext") as {
      getTools(): Promise<{ name: string }[]>;
      executeTool(tool: object, input: object): Promise<string>;
    };
    const tool = (await context.getTools()).find((candidate) => candidate.name === "request_order_confirmation");
    if (!tool) throw new Error("no tool");
    const ask = async () => (JSON.parse(await context.executeTool(tool, { expected_total: "PLN 444.00" })) as { status: string }).status;
    return [await ask(), await ask()];
  });
  await cancel.click();
  await page.waitForTimeout(200);
  await expect(dialog).toBeVisible();
  await confirm.click();
  expect(await results).toEqual(["declined", "placed"]);
  expect(state.orders).toBe(1);
});

test("a different total: refused up front, and confirmed again when it changes under the dialog", async ({ page }) => {
  const { state, dialog, confirm } = await stubCheckout(page);
  expect(await request(page, "PLN 400.00")).toMatchObject({ ok: false, error: { code: "total_mismatch" } });
  await expect(dialog).toBeHidden();

  const result = request(page);
  await expect(dialog).toBeVisible();
  state.total = "PLN 500.00";
  await confirm.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toContainText("500.00");
  expect(state.orders).toBe(0);
  await confirm.click();
  expect(await result).toMatchObject({ ok: true, status: "placed", total: "PLN 500.00" });
  expect(state.orders).toBe(1);
});

test("data that cannot be checked again and a rejected order → error, no false success", async ({ page }) => {
  const { state, dialog, confirm } = await stubCheckout(page);
  state.rejectOrder = true;
  const rejected = request(page);
  await confirm.click();
  expect(await rejected).toMatchObject({ ok: false, error: { code: "order_rejected" } });
  await expect(page.locator("[data-place-order-error]")).toBeVisible();
  expect(state.orders).toBe(1);

  const unchecked = request(page);
  await expect(dialog).toBeVisible();
  state.failLoad = true;
  await confirm.click();
  expect(await unchecked).toMatchObject({ ok: false });
  expect(state.orders).toBe(1);
  expect(await toolNames(page)).toContain("request_order_confirmation");
});
