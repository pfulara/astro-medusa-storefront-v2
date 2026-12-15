import { expect, test } from "@playwright/test";
import { callTool, stubCheckout, toolNames, WEBMCP_LAUNCH } from "../webmcp";

/** `WEBMCP_PLACE_ORDER=true`: the agent chooses delivery and payment and places the order itself. */

test.use({ launchOptions: WEBMCP_LAUNCH });

const total = { expected_total: "PLN 444.00" };

test("delivery → payment → order, exactly once, without a dialog", async ({ page }) => {
  const { state, dialog } = await stubCheckout(page);
  expect(await toolNames(page)).not.toContain("request_order_confirmation");
  expect(await callTool(page, "select_shipping_option", { option_id: "so_1" })).toMatchObject({ ok: true, step: "ready" });
  expect(await callTool(page, "select_payment_method", { method_id: "pp_unknown" })).toMatchObject({ ok: false });
  expect(await callTool(page, "select_payment_method", { method_id: "pp_system_default" })).toMatchObject({ ok: true, step: "ready" });

  const results = await Promise.all([callTool(page, "place_order", total), callTool(page, "place_order", total)]);
  expect(results.filter((result) => result["status"] === "placed")).toHaveLength(1);
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/order\/confirmed\/order_1$/);
  expect(state.orders).toBe(1);
});

test("a different or changed total and a rejected order → error, no order", async ({ page }) => {
  const { state } = await stubCheckout(page);
  expect(await callTool(page, "place_order", { expected_total: "PLN 400.00" })).toMatchObject({ ok: false, error: { code: "total_mismatch" } });

  state.total = "PLN 500.00";
  expect(await callTool(page, "place_order", total)).toMatchObject({ ok: false, error: { code: "checkout_changed" } });
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: true, total: "PLN 500.00" });
  expect(state.orders).toBe(0);

  state.rejectOrder = true;
  expect(await callTool(page, "place_order", { expected_total: "PLN 500.00" })).toMatchObject({ ok: false, error: { code: "order_rejected" } });
  await expect(page.locator("[data-place-order-error]")).toBeVisible();
});
