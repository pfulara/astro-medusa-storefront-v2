import { describe, expect, it } from "vitest";

/**
 * Scope guard for orders and payments. Stage 18: an order is placed only by the
 * Medusa checkout adapter (payment collection + provider session from the backend +
 * `complete`). Nothing else finalizes a cart or touches payments;
 * nowhere is there payment authorization / capture, refunds or transfers.
 * The test scans the source code (file contents through `import.meta.glob` with `?raw` — no Node API).
 */

const sources = import.meta.glob<string>("/src/**/*.{ts,astro,mjs}", { query: "?raw", import: "default", eager: true });

/** The only file allowed to place an order (stage 18). */
const ORDER_ADAPTER = "/src/lib/store/adapters/medusa/checkout.ts";

/** Allowed only in `ORDER_ADAPTER`. */
const ORDER_ONLY = [/\/complete\b/, /payment-collections/, /payment-sessions/];

const FORBIDDEN = [
  // Stage 17: orders may only be read (separate test below); no transfers or returns.
  /\/transfer\/(request|accept|decline|cancel)/,
  /\/store\/returns/,
  /createAndCompleteReturn|createReturn/,
  /reset-password/,
  // The Medusa SDK is not used — an order goes only through the verified adapter calls.
  /\.complete\(/,
  /initiatePaymentSession/,
  /createPaymentCollection/,
  /authorizePayment/,
  /\/capture\b/,
  /\/authorize\b/,
];

/**
 * Allowlist of Store API endpoints used by the storefront (stage 12).
 * A new endpoint requires a deliberate addition here — after checking that it does not
 * create an order or initiate a payment outside the Medusa checkout adapter.
 * `payment-providers` is read-only access to the provider list (presenting methods).
 */
const ALLOWED_STORE_ENDPOINTS = new Set([
  "/store/carts",
  "/store/carts/{}",
  // The `cartPath(id, suffix)` template — suffixes are guarded by a separate test below.
  "/store/carts/{}{}",
  "/store/carts/{}/line-items",
  "/store/carts/{}/line-items/{}",
  "/store/carts/{}/shipping-methods",
  "/store/shipping-options",
  "/store/shipping-options/{}/calculate",
  "/store/payment-providers",
  // Stage 18: order placement (only the Medusa checkout adapter — test below).
  "/store/payment-collections",
  "/store/payment-collections/{}/payment-sessions",
  "/store/products",
  "/store/collections",
  "/store/product-categories",
  // Stage 15: reading the region for catalog pricing (`region_id` for `calculated_price`).
  "/store/regions",
  // Stage 17: customer account — profile, addresses, reading orders, cart assignment (no order creation).
  "/store/customers",
  "/store/customers/me",
  "/store/customers/me/addresses",
  "/store/customers/me/addresses/{}",
  "/store/orders",
  "/store/orders/{}",
  "/store/carts/{}/customer",
]);

/** `/store/...` paths from literals in code; `${...}` interpolations → `{}`. */
function storeEndpoints(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/["'`](\/store\/[^"'`?\s]*)/g)) {
    const path = (match[1] ?? "").replace(/\$\{[^}]*\}/g, "{}");
    found.push(path);
  }
  return found;
}

/** Checkout API actions — data preparation and (stage 18) order placement. */
const ALLOWED_CHECKOUT_ACTIONS = ["load", "update-details", "select-shipping", "place-order"];

describe("no calls that finalize an order / payment", () => {
  it("scans the source code", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
  });

  it.each(Object.entries(sources))("%s", (path, source) => {
    for (const pattern of FORBIDDEN) expect(source, `${path} matches ${pattern}`).not.toMatch(pattern);
    if (path !== ORDER_ADAPTER) {
      for (const pattern of ORDER_ONLY) expect(source, `${path} matches ${pattern}`).not.toMatch(pattern);
    }
  });

  it("cart finalization occurs exactly once — in the Medusa checkout adapter", () => {
    const adapter = sources[ORDER_ADAPTER] ?? "";
    expect(adapter.match(/cartPath\(\w+,\s*"\/complete"\)/g)).toHaveLength(1);
  });

  it("mock mode does not place orders", () => {
    expect(sources["/src/lib/store/adapters/mock/checkout.ts"]).toMatch(/placesOrders: false/);
  });

  it("WebMCP: tools have no path of their own to place an order — it always goes through the checkout page", () => {
    const users = Object.entries(sources).filter(([, source]) => source.includes("placeOrderRequest"));
    expect(users.map(([path]) => path).sort()).toEqual([
      "/src/components/checkout/checkout-client.ts",
      "/src/components/checkout/checkout-page.ts",
    ]);
    const tools = Object.entries(sources).filter(([path]) => /\/webmcp\//.test(path));
    expect(tools.length).toBeGreaterThan(5);
    for (const [path, source] of tools) expect(source, path).not.toMatch(/place-order|\/api\/checkout/);
  });

  it("the checkout protocol has only known actions", () => {
    const protocol = sources["/src/lib/checkout/protocol.ts"] ?? "";
    const actions = [...protocol.matchAll(/action: "([a-z-]+)"/g)].map((match) => match[1]);
    expect(actions).toEqual(ALLOWED_CHECKOUT_ACTIONS);
  });

  it("all Store API endpoints are on the allowlist", () => {
    const unexpected = Object.entries(sources).flatMap(([path, source]) =>
      storeEndpoints(source)
        .filter((endpoint) => !ALLOWED_STORE_ENDPOINTS.has(endpoint))
        .map((endpoint) => `${path}: ${endpoint}`),
    );
    expect(unexpected).toEqual([]);
  });

  it("dynamic cart path suffixes are only allowed literals", () => {
    // `cartPath(id, suffix)` in the checkout adapter — the suffix must be a known literal.
    const checkout = sources["/src/lib/store/adapters/medusa/checkout.ts"] ?? "";
    // Calls with two arguments (the function definition has type annotations, so it does not match `\w+,`).
    const suffixArgs = [...checkout.matchAll(/cartPath\(\w+,\s*([^)]*)\)/g)].map((match) => (match[1] ?? "").trim());
    expect(suffixArgs.length).toBeGreaterThan(0);
    for (const suffix of suffixArgs) expect(['"/shipping-methods"', '"/complete"']).toContain(suffix);
  });

  it("orders are only read (GET) — in the account and confirmation adapter", () => {
    const calls = Object.entries(sources).flatMap(([path, source]) =>
      [...source.matchAll(/request\(\s*"([A-Z]+)",\s*[`"']\/store\/orders/g)].map((match) => ({ path, method: match[1] })),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(["/src/lib/store/adapters/medusa/customer.ts", ORDER_ADAPTER]).toContain(call.path);
      expect(call.method).toBe("GET");
    }
  });

  it("the orders endpoint only answers GET", () => {
    const endpoint = sources["/src/pages/api/account/orders.ts"] ?? "";
    expect([...endpoint.matchAll(/export const ([A-Z]+): APIRoute/g)].map((match) => match[1])).toEqual(["GET"]);
  });

  it("the only confirmation page is /order/confirmed/[id]", () => {
    // Stage 17: the customer's order history (`/account/orders`) — view only.
    // `/api/account/orders` is the same history as JSON for WebMCP tools (GET only — test below).
    const pages = Object.keys(sources).filter(
      (path) =>
        path.startsWith("/src/pages/") && !path.startsWith("/src/pages/account/orders/") && path !== "/src/pages/api/account/orders.ts",
    );
    expect(pages.filter((path) => /order|confirmation|success|thank/i.test(path))).toEqual(["/src/pages/order/confirmed/[id].astro"]);
  });
});
