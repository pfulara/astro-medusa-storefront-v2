import { expect, test } from "@playwright/test";
import { LOCAL_MODELS_SKIP_REASON, localModelsAvailable } from "../../tests/local-models";
import { callTool, toolNames, WEBMCP_LAUNCH } from "../webmcp";

/** WebMCP in demo mode: the whole path to the checkout summary using only the tools. */

test.use({ launchOptions: WEBMCP_LAUNCH });

const CHECKOUT_TOOLS = ["get_checkout", "select_shipping_option", "set_delivery_details"];

interface Found {
  products: { handle: string }[];
}
interface Details {
  product_id: string;
  variants: { variant_id: string; availability: string }[];
}

test("search → product → bag → checkout summary, without placing an order", async ({ page }) => {
  await page.goto("/");
  const found = (await callTool(page, "search_products", { categories: ["running"], in_stock: true })) as unknown as Found;
  const handle = found.products[0]?.handle ?? "";
  const product = (await callTool(page, "get_product", { handle })) as unknown as Details;
  const variant = product.variants.find((candidate) => candidate.availability === "in_stock");

  expect(await callTool(page, "add_to_cart", { product_id: product.product_id, variant_id: variant?.variant_id })).toMatchObject({ ok: true, item_count: 1 });
  // The user sees the same confirmation as after a click.
  await expect(page.locator("[data-cart-drawer-line] [data-cart-line]")).toHaveCount(1);
  await expect(page.locator("#cart-drawer")).toBeVisible();

  expect(await callTool(page, "open_page", { page: "checkout" })).toMatchObject({ ok: true, opening: "/checkout" });
  await expect(page).toHaveURL(/\/checkout$/);
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: true, step: "details", places_orders: false });

  expect(await callTool(page, "set_delivery_details", { email: "nope", country_code: "pl" })).toMatchObject({
    ok: false,
    error: { field_errors: { email: expect.any(String), city: expect.any(String) } },
  });
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");

  const saved = await callTool(page, "set_delivery_details", {
    email: "jan.kowalski@example.com",
    first_name: "Jan",
    last_name: "Kowalski",
    address1: "Prosta 1",
    postal_code: "00-001",
    city: "Warszawa",
  });
  expect(saved).toMatchObject({ ok: true, step: "delivery" });
  const option = (saved["shipping_options"] as { id: string; available: boolean }[]).find((candidate) => candidate.available);
  const ready = await callTool(page, "select_shipping_option", { option_id: option?.id });
  expect(ready).toMatchObject({ ok: true, step: "ready", total: expect.stringMatching(/^PLN \d/) });
  expect(JSON.stringify(ready)).not.toMatch(/kowalski|prosta/i);
  await expect(page.locator("[data-review]")).toBeVisible();

  // Demo boundary: there is no tool that could ask for an order.
  expect(await toolNames(page)).toEqual(expect.arrayContaining(CHECKOUT_TOOLS));
  expect(await toolNames(page)).not.toContain("request_order_confirmation");
});

test("a cart change on the checkout page refreshes the summary", async ({ page }) => {
  await page.goto("/checkout");
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: false, error: { code: "cart_empty" } });
  const item = { product_id: "prod_care_kit", variant_id: "variant_care-kit_default" };
  await callTool(page, "add_to_cart", item);
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: true, cart: { item_count: 1 } });
  await callTool(page, "add_to_cart", item);
  expect(await callTool(page, "get_checkout")).toMatchObject({ ok: true, cart: { item_count: 2, subtotal: "PLN 178.00" } });
  await expect(page.locator("[data-summary-totals] [data-slot='count']")).toHaveText("2 items");
});

test("custom design: visible in the customizer, then in the bag", async ({ page }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  await page.goto("/products/urban-runner");
  const start = await callTool(page, "customize_sneaker");
  await expect(page.locator("[data-customizer-panel]")).toBeHidden();
  const [palette] = start["available_colors"] as { parts: string[]; colors: string[] }[];
  const part = palette?.parts[0] ?? "";
  const color = palette?.colors.find((name) => name !== (start["parts"] as Record<string, string>)[part]) ?? "";

  expect(await callTool(page, "customize_sneaker", { parts: { [part]: "No such color" } })).toMatchObject({ ok: false, error: { code: "invalid_design" } });
  const designed = await callTool(page, "customize_sneaker", { parts: { [part]: color } });
  expect(designed).toMatchObject({ ok: true, is_custom: true, parts: { [part]: color } });
  await expect(page.locator("[data-customizer-panel]")).toBeVisible();
  await expect(page.locator("[data-customizer-design-id]")).toHaveText(String(designed["design_id"]));
  await expect(page.locator("[data-sneaker-customizer] [data-model-viewer]")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });

  expect(
    await callTool(page, "add_custom_design_to_cart", { design_id: designed["design_id"], options: { Size: "41" } }),
  ).toMatchObject({ ok: true, items: [{ design_id: designed["design_id"], unit_price: "PLN 559.00" }] });

  // Back to a standard colorway: the design is no longer custom and the purchase panel follows.
  const colorway = (designed["colorways"] as string[])[0] ?? "";
  expect(await callTool(page, "customize_sneaker", { colorway })).toMatchObject({ ok: true, is_custom: false, colorway });
  await expect(page.locator("[data-variant-form] [data-selected-value]").first()).toHaveText(colorway);
});

test("order history is not offered without a signed-in customer", async ({ page, request }) => {
  await page.goto("/");
  expect(await callTool(page, "get_cart")).toMatchObject({ ok: true, item_count: 0 });
  expect(await toolNames(page)).not.toContain("get_orders");
  expect((await request.get("/api/account/orders")).status()).toBe(401);
});
