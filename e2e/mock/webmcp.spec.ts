import { expect, test } from "@playwright/test";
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
