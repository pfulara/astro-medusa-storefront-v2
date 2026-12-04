import { expect, test, type Page } from "@playwright/test";
import { LOCAL_MODELS_SKIP_REASON, localModelsAvailable } from "../../tests/local-models";

/**
 * Main demo path in mock mode (stage 12, scenarios 1–6):
 * Homepage → Explore → filters → product → variant → 3D customization → cart →
 * refresh → Checkout (details, address, shipping, summary) — without an order.
 */

const PRODUCT_HANDLE = "urban-runner";

async function chooseFirstAvailableVariant(page: Page): Promise<void> {
  const fieldsets = page.locator("[data-variant-form] fieldset[data-option-id]");
  const count = await fieldsets.count();
  for (let index = 0; index < count; index += 1) {
    const option = fieldsets.nth(index).locator('input[data-option-value][data-status="available"]').first();
    const id = await option.getAttribute("id");
    // The radio is visually hidden (sr-only) — the user clicks the label.
    await page.locator(`label[for="${id}"]`).click();
    await expect(option).toBeChecked();
  }
  await expect(page.locator("[data-add-to-bag]")).toBeEnabled();
}

async function addToBag(page: Page): Promise<void> {
  await page.locator("[data-add-to-bag]").click();
  // The drawer confirms the item after adding; we close it to continue.
  const drawerLine = page.locator("[data-cart-drawer-line] [data-cart-line]");
  await expect(drawerLine).toHaveCount(1);
  await page.keyboard.press("Escape");
}

test("homepage → explore → category filter → product page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByRole("navigation").getByRole("link", { name: "Explore" }).first().click();
  await expect(page).toHaveURL(/\/explore$/);

  const summary = page.locator("[data-catalog-summary]");
  const before = await summary.textContent();
  await page.locator('input[name="category"][value="running"]').first().check({ force: true });
  await expect(page).toHaveURL(/category=running/);
  await expect(summary).not.toHaveText(before ?? "");

  const firstCard = page.locator("[data-catalog-results] a[href^='/products/']").first();
  const href = await firstCard.getAttribute("href");
  await firstCard.click();
  await expect(page).toHaveURL(new RegExp(`${href ?? "/products/"}`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("variant selection → cart → quantity change → removal", async ({ page }) => {
  await page.goto(`/products/${PRODUCT_HANDLE}`);
  await expect(page.locator("[data-add-to-bag]")).toBeDisabled();
  await chooseFirstAvailableVariant(page);
  await addToBag(page);

  await page.goto("/cart");
  const lines = page.locator("[data-cart-lines] [data-cart-line]");
  await expect(lines).toHaveCount(1);
  const subtotal = page.locator("[data-cart-summary] [data-slot='subtotal']");
  const single = (await subtotal.textContent())?.trim() ?? "";
  expect(single).toMatch(/PLN/);

  await lines.first().locator("[data-slot='quantity']").selectOption("2");
  await expect(subtotal).not.toHaveText(single);
  await expect(page.locator("[data-cart-summary] [data-slot='count']")).toContainText("2");

  await page.reload();
  await expect(lines).toHaveCount(1);
  await expect(lines.first().locator("[data-slot='quantity']")).toHaveValue("2");

  await lines.first().locator("[data-slot='remove']").click();
  await expect(page.locator("[data-cart-state='empty']")).toBeVisible();
});

test("3D customization → cart → refresh keeps the design", async ({ page }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  await page.goto(`/products/${PRODUCT_HANDLE}`);
  await chooseFirstAvailableVariant(page);

  // “Customize” next to the color option: 3D view + customizer panel in place of the product info.
  const open = page.locator("[data-customizer-open]");
  await open.click();
  const panel = page.locator("[data-customizer-panel]");
  const controls = panel.locator("[data-customizer-controls]");
  await expect(controls).toBeVisible();
  await expect(page.locator("[data-pdp-info]")).toBeHidden();
  await expect(page.locator("[data-customizer-heading]")).toBeFocused();
  // Viewer ready = the customizer knows the model's available zones (WebGL works in headless Chromium).
  await expect(page.locator("[data-sneaker-customizer] [data-model-viewer]")).toHaveAttribute("data-state", "ready", {
    timeout: 15_000,
  });

  // Change the color of the first zone to one different from the current one. We fix the id once — the
  // `:not(:checked)` selector would point to a different element after the click.
  const zone = controls.locator("fieldset[data-customizer-zone]").first();
  const swatchId = await zone.locator("input[data-customizer-swatch]:not(:checked):not(:disabled)").first().getAttribute("id");
  await controls.locator(`label[for="${swatchId}"]`).click();
  await expect(page.locator(`[id="${swatchId}"]`)).toBeChecked();
  await expect(controls.locator("[data-customizer-reset]")).toBeEnabled();
  const designId = (await controls.locator("[data-customizer-design-id]").textContent())?.trim() ?? "";
  expect(designId).not.toBe("");

  // “Done” returns to the purchase panel (focus on the button that opened the panel); the design stays.
  await panel.locator("[data-customizer-close]").click();
  await expect(panel).toBeHidden();
  await expect(page.locator("[data-pdp-info]")).toBeVisible();
  await expect(open).toBeFocused();

  await addToBag(page);
  await page.goto("/cart");
  const line = page.locator("[data-cart-lines] [data-cart-line]").first();
  await expect(line.locator("[data-slot='design']")).toBeVisible();
  await expect(line.locator("[data-slot='design-id']")).toHaveText(designId);

  await page.reload();
  await expect(line.locator("[data-slot='design-id']")).toHaveText(designId);
});

test("custom design without a color choice: “Customized” + size → cart; choosing a color returns to the colorway", async ({ page }) => {
  test.skip(!localModelsAvailable, LOCAL_MODELS_SKIP_REASON);
  await page.goto(`/products/${PRODUCT_HANDLE}`);
  const addButton = page.locator("[data-add-to-bag]");
  const customizedChoice = page.locator("[data-customized-choice]");
  await expect(customizedChoice).toBeHidden();

  await page.locator("[data-customizer-open]").click();
  const panel = page.locator("[data-customizer-panel]");
  const controls = panel.locator("[data-customizer-controls]");
  await expect(page.locator("[data-sneaker-customizer] [data-model-viewer]")).toHaveAttribute("data-state", "ready", {
    timeout: 15_000,
  });
  const zone = controls.locator("fieldset[data-customizer-zone]").first();
  const swatchId = await zone.locator("input[data-customizer-swatch]:not(:checked):not(:disabled)").first().getAttribute("id");
  await controls.locator(`label[for="${swatchId}"]`).click();
  await panel.locator("[data-customizer-close]").click();

  // The color is replaced by “Customized” — only the size is still required.
  const colorFieldset = page.locator("[data-variant-form] fieldset[data-option-id]").first();
  await expect(customizedChoice).toBeVisible();
  await expect(customizedChoice.locator("input")).toBeChecked();
  await expect(colorFieldset.locator("[data-selected-value]")).toHaveText("Customized");
  await expect(colorFieldset.locator("input[data-option-value]:checked")).toHaveCount(0);
  await expect(addButton).toBeDisabled();
  await expect(page.locator("[data-purchase-status-text]")).toHaveText("Select a size to see availability");

  const sizeFieldset = page.locator("[data-variant-form] fieldset[data-option-id]").nth(1);
  const size = sizeFieldset.locator('input[data-option-value][data-status="available"]').first();
  const sizeValue = (await size.getAttribute("value")) ?? "";
  await page.locator(`label[for="${await size.getAttribute("id")}"]`).click();
  await expect(addButton).toBeEnabled();
  await expect(customizedChoice.locator("input")).toBeChecked();
  // Stage 19: the Custom variant price (model price + 130 PLN), not the base variant's.
  await expect(page.locator("[data-price-amount]").first()).toHaveText(/559\.00/);

  await addToBag(page);
  await page.goto("/cart");
  const line = page.locator("[data-cart-lines] [data-cart-line]").first();
  await expect(line).toContainText(`Color: Customized · Size: ${sizeValue}`);
  await expect(line).toContainText("559.00");
  await expect(line.locator("[data-slot='design']")).toBeVisible();

  // The design draft survived navigation; choosing a color drops “Customized” and resets the design to the colorway.
  await page.goto(`/products/${PRODUCT_HANDLE}`);
  await expect(customizedChoice.locator("input")).toBeChecked();
  const color = colorFieldset.locator('input[data-option-value][data-status="available"]').first();
  await page.locator(`label[for="${await color.getAttribute("id")}"]`).click();
  await expect(color).toBeChecked();
  await expect(customizedChoice).toBeHidden();
  await expect(controls.locator("[data-customizer-reset]")).toBeDisabled();
});

test("checkout: details → address → shipping → summary, without placing an order", async ({ page }) => {
  await page.goto(`/products/${PRODUCT_HANDLE}`);
  await chooseFirstAvailableVariant(page);
  await addToBag(page);

  await page.goto("/checkout");
  await expect(page.locator("[data-checkout-state='ready']")).toBeVisible();

  const form = page.locator("[data-details-form]");
  // Validation: an empty form shows errors next to the fields.
  await form.locator("[data-details-submit]").click();
  await expect(form.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");

  await form.getByLabel("Email").fill("jan.kowalski@example.com");
  await form.getByLabel("First name").fill("Jan");
  await form.getByLabel("Last name").fill("Kowalski");
  await form.getByLabel("Country").selectOption("pl");
  await form.getByLabel("Street address").fill("ul. Przykładowa 1");
  await form.getByLabel("Postal code").fill("00-001");
  await form.getByLabel("City").fill("Warszawa");
  await form.locator("[data-details-submit]").click();

  const shipping = page.locator("[data-shipping-options]");
  await expect(shipping).toBeVisible();
  await shipping.locator("input[type='radio']:not([disabled])").first().check({ force: true });

  const review = page.locator("[data-review]");
  await expect(review).toBeVisible();
  await expect(review.locator("[data-slot='email']")).toHaveText("jan.kowalski@example.com");

  // Demo boundary: no place-order button and no success message.
  await expect(page.getByRole("button", { name: /place order|pay now|buy now|complete/i })).toHaveCount(0);
  await expect(page.getByText(/order (has been )?(placed|confirmed)|thank you for your order/i)).toHaveCount(0);
  await expect(page.getByText(/demo/i).first()).toBeVisible();
});
