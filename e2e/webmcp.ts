import { expect, type Page } from "@playwright/test";

/** Calls tools through the browser's own WebMCP API — requires the launch flag below. */
export const WEBMCP_LAUNCH = { args: ["--enable-blink-features=WebMCP"] };

export type ToolOutput = Record<string, unknown> & { ok: boolean };

interface PageModelContext {
  getTools(): Promise<{ name: string }[]>;
  executeTool(tool: { name: string }, input: object, options?: { signal: AbortSignal }): Promise<string>;
}

export function toolNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const context = Reflect.get(document, "modelContext") as PageModelContext;
    return (await context.getTools()).map((tool) => tool.name).sort();
  });
}

/** `abortAfter` — the agent gives up after this many milliseconds. */
export async function callTool(page: Page, name: string, input: object = {}, abortAfter?: number): Promise<ToolOutput> {
  // Tools are registered after the page scripts load.
  await expect.poll(() => toolNames(page)).toContain(name);
  const text = await page.evaluate(
    async ([toolName, toolInput, delay]) => {
      const context = Reflect.get(document, "modelContext") as PageModelContext;
      const tool = (await context.getTools()).find((candidate) => candidate.name === toolName);
      if (!tool) throw new Error(`no tool ${toolName}`);
      const controller = new AbortController();
      if (delay !== null) setTimeout(() => controller.abort(), delay);
      try {
        return await context.executeTool(tool, toolInput, { signal: controller.signal });
      } catch (error) {
        return JSON.stringify({ ok: false, thrown: String(error) });
      }
    },
    [name, input, abortAfter ?? null] as const,
  );
  return JSON.parse(text) as ToolOutput;
}

const details = { email: "ada@example.com", addressLines: ["Ada Nowak", "Prosta 1", "00-950 Warszawa", "Poland"] };
const form = { email: "ada@example.com", firstName: "Ada", lastName: "Nowak", address1: "Prosta 1", address2: "", postalCode: "00-950", city: "Warszawa", countryCode: "pl", phone: "" };

/** `/checkout` in `medusa` mode on stubbed responses: a complete checkout ready for the order. */
export async function stubCheckout(page: Page) {
  const state = { total: "PLN 444.00", failLoad: false, orders: 0, rejectOrder: false };
  const cart = () => ({
    itemCount: 1,
    items: [{ id: "li_1", productTitle: "Velocity Knit", variantLabel: "Size: 42", href: null, image: null, quantity: 1, maxQuantity: 10, unitPrice: "PLN 429.00", total: "PLN 429.00", design: null }],
    subtotal: "PLN 429.00",
    total: state.total,
  });
  await page.route("**/api/cart", (route) => route.fulfill({ json: { ok: true, cart: cart(), token: null, persistence: "server", notices: [], lineItemId: null } }));
  await page.route("**/order/confirmed/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Order confirmed</h1>" }));
  await page.route("**/api/checkout", async (route) => {
    const action = (route.request().postDataJSON() as { action: string }).action;
    if (action === "place-order") {
      state.orders += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return route.fulfill(
        state.rejectOrder
          ? { status: 422, json: { ok: false, error: { code: "order_rejected", message: "We couldn't place your order." } } }
          : { json: { ok: true, order: { id: "order_1", displayId: "#7" }, redirect: "/order/confirmed/order_1" } },
      );
    }
    if (state.failLoad) return route.fulfill({ status: 503, json: { ok: false, error: { code: "backend_unavailable", message: "Not responding." } } });
    const summary = { subtotal: "PLN 429.00", shipping: "PLN 15.00", total: state.total };
    return route.fulfill({
      json: {
        ok: true,
        checkout: {
          cart: cart(),
          countries: [{ code: "pl", name: "Poland" }],
          form,
          details,
          shipping: { status: "ready", options: [{ id: "so_1", name: "Courier", description: null, price: "PLN 15.00", available: true, selected: true }] },
          paymentMethods: [{ id: "pp_system_default", label: "Manual payment", description: null }],
          summary,
          review: { details, shippingName: "Courier", shippingPrice: "PLN 15.00", summary },
        },
        token: null,
        persistence: "server",
        placesOrders: true,
        notices: [],
      },
    });
  });
  await page.goto("/checkout");
  const checkout = await callTool(page, "get_checkout");
  expect(checkout).toMatchObject({ ok: true, step: "ready", total: "PLN 444.00" });
  const dialog = page.getByRole("dialog", { name: "Place this order?" });
  return { state, dialog, confirm: dialog.getByRole("button", { name: "Place order" }), cancel: dialog.getByRole("button", { name: "Cancel" }) };
}
