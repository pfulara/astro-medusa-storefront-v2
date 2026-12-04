/**
 * Medusa Store API v2 mock + Auth module for the customer account (stage 17) — contract
 * tests without a running backend. Response shape as in
 * `@medusajs/medusa` 2.23: `{ token }`, `{ customer }`, `{ addresses }`,
 * `{ orders, count, limit, offset }`, `{ order }`. Tokens are JWTs with `exp`
 * and `actor_id` (the signature does not matter — the "backend" verifies it).
 *
 * The mock does not support creating returns or order transfers — such a
 * call ends with 404.
 */

export interface FakeAccountCall {
  method: string;
  path: string;
  search: string;
  authorization: string | null;
  publishableKey: string | null;
  body: unknown;
}

interface Identity {
  email: string;
  password: string;
  customerId: string | null;
  mfa: boolean;
}

export interface FakeOrder {
  id: string;
  customer_id: string | null;
  display_id: number;
  status: string;
  payment_status: string;
  fulfillment_status: string;
  currency_code: string;
  created_at: string;
  email: string;
  total: number;
  item_total: number;
  shipping_total: number;
  tax_total: number;
  discount_total: number;
  items: Record<string, unknown>[];
  shipping_address: Record<string, unknown> | null;
  shipping_methods: { name: string }[];
}

export const NOW_SECONDS = 1_900_000_000;

export function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createFakeMedusaAccount() {
  const calls: FakeAccountCall[] = [];
  const identities = new Map<string, Identity>();
  const customers = new Map<string, Record<string, unknown>>();
  const addresses = new Map<string, Record<string, unknown>[]>();
  const orders: FakeOrder[] = [];
  const cartOwners = new Map<string, string>();
  /** Revoked tokens (e.g. "expired session"). */
  const revoked = new Set<string>();
  let sequence = 0;

  function tokenFor(identity: Identity): string {
    sequence += 1;
    return fakeJwt({ actor_id: identity.customerId ?? "", auth_identity_id: identity.email, exp: NOW_SECONDS + 86_400, n: sequence });
  }

  function auth(request: Request): { identity: Identity; customerId: string | null } | null {
    const header = request.headers.get("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token || revoked.has(token)) return null;
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    if (!isRecord(payload) || typeof payload["auth_identity_id"] !== "string") return null;
    const identity = identities.get(payload["auth_identity_id"]);
    if (!identity) return null;
    const actor = typeof payload["actor_id"] === "string" && payload["actor_id"] !== "" ? payload["actor_id"] : null;
    return { identity, customerId: actor };
  }

  function customerAddresses(customerId: string): Record<string, unknown>[] {
    const list = addresses.get(customerId) ?? [];
    addresses.set(customerId, list);
    return list;
  }

  function applyDefault(list: Record<string, unknown>[], current: Record<string, unknown>): void {
    if (current["is_default_shipping"] === true) for (const other of list) if (other !== current) other["is_default_shipping"] = false;
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body: unknown = request.method === "GET" || request.method === "DELETE" ? undefined : await request.json();
    calls.push({
      method: request.method,
      path: url.pathname,
      search: url.search,
      authorization: request.headers.get("authorization"),
      publishableKey: request.headers.get("x-publishable-api-key"),
      body,
    });
    const data = isRecord(body) ? body : {};
    const path = url.pathname;

    if (request.method === "POST" && path === "/auth/customer/emailpass/register") {
      const email = String(data["email"]);
      if (identities.has(email)) return json({ type: "unauthorized", message: "Identity with email already exists" }, 401);
      const identity: Identity = { email, password: String(data["password"]), customerId: null, mfa: false };
      identities.set(email, identity);
      return json({ token: tokenFor(identity) });
    }

    if (request.method === "POST" && path === "/auth/customer/emailpass") {
      const identity = identities.get(String(data["email"]));
      if (!identity || identity.password !== data["password"] || !identity.customerId) {
        return json({ type: "unauthorized", message: "Invalid email or password" }, 401);
      }
      if (identity.mfa) return json({ mfa_required: true, mfa_challenge: { id: "mfa_1" }, token: tokenFor({ ...identity, customerId: null }) });
      return json({ token: tokenFor(identity) });
    }

    if (request.method === "POST" && path === "/store/customers") {
      const session = auth(request);
      if (!session || session.customerId) return json({ type: "unauthorized", message: "Unauthorized" }, 401);
      const id = `cus_${customers.size + 1}`;
      const customer = { id, email: data["email"], first_name: data["first_name"], last_name: data["last_name"], phone: null };
      customers.set(id, customer);
      session.identity.customerId = id;
      return json({ customer });
    }

    if (path === "/store/regions" && request.method === "GET") {
      return json({
        regions: [
          { id: "reg_pl", name: "Poland", currency_code: "pln", countries: [{ iso_2: "pl", display_name: "Poland" }] },
          { id: "reg_eu", name: "Europe", currency_code: "eur", countries: [{ iso_2: "de", display_name: "Germany" }, { iso_2: "pl", display_name: "Poland" }] },
        ],
      });
    }

    const orderMatch = /^\/store\/orders\/([^/]+)$/.exec(path);
    if (request.method === "GET" && orderMatch) {
      // As in Medusa: order details without authentication.
      const order = orders.find((candidate) => candidate.id === orderMatch[1]);
      return order ? json({ order }) : json({ type: "not_found", message: "Order not found" }, 404);
    }

    const session = auth(request);
    if (path.startsWith("/store/customers/me") || path === "/store/orders" || /^\/store\/carts\/[^/]+\/customer$/.test(path)) {
      if (!session?.customerId) return json({ type: "unauthorized", message: "Unauthorized" }, 401);
    }
    const customerId = session?.customerId ?? "";

    if (path === "/store/customers/me") {
      const customer = customers.get(customerId);
      if (!customer) return json({ type: "not_found" }, 404);
      if (request.method === "POST") Object.assign(customer, data);
      return json({ customer });
    }

    if (path === "/store/customers/me/addresses") {
      const list = customerAddresses(customerId);
      if (request.method === "GET") return json({ addresses: list, count: list.length, offset: 0, limit: 100 });
      const address = { ...data, id: `addr_${++sequence}` };
      list.push(address);
      applyDefault(list, address);
      return json({ customer: customers.get(customerId) });
    }

    const addressMatch = /^\/store\/customers\/me\/addresses\/([^/]+)$/.exec(path);
    if (addressMatch) {
      const list = customerAddresses(customerId);
      const index = list.findIndex((address) => address["id"] === addressMatch[1]);
      if (index < 0) return json({ type: "not_found" }, 404);
      if (request.method === "DELETE") {
        list.splice(index, 1);
        return json({ id: addressMatch[1], object: "customer_address", deleted: true });
      }
      const address = list[index] ?? {};
      Object.assign(address, data);
      applyDefault(list, address);
      return json({ customer: customers.get(customerId) });
    }

    if (path === "/store/orders" && request.method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const own = orders.filter((order) => order.customer_id === customerId).sort((a, b) => b.created_at.localeCompare(a.created_at));
      return json({ orders: own.slice(offset, offset + limit), count: own.length, offset, limit });
    }

    const cartMatch = /^\/store\/carts\/([^/]+)\/customer$/.exec(path);
    if (cartMatch && request.method === "POST") {
      cartOwners.set(cartMatch[1] ?? "", customerId);
      return json({ cart: { id: cartMatch[1], customer_id: customerId } });
    }

    return json({ message: "Not found" }, 404);
  };

  return {
    fetch: fetchImpl,
    calls,
    identities,
    customers,
    orders,
    cartOwners,
    revoked,
    /** Account ready to log in (without going through registration). */
    seedCustomer(email: string, password: string, options: { mfa?: boolean } = {}): string {
      const id = `cus_${customers.size + 1}`;
      customers.set(id, { id, email, first_name: "Ada", last_name: "Nowak", phone: null });
      identities.set(email, { email, password, customerId: id, mfa: options.mfa ?? false });
      return id;
    },
  };
}

export function fakeOrder(overrides: Partial<FakeOrder> & Pick<FakeOrder, "id" | "customer_id">): FakeOrder {
  return {
    display_id: 1001,
    status: "pending",
    payment_status: "captured",
    fulfillment_status: "delivered",
    currency_code: "pln",
    created_at: "2026-11-02T10:00:00.000Z",
    email: "ada@example.com",
    total: 444.99,
    item_total: 429.99,
    shipping_total: 15,
    tax_total: 83.21,
    discount_total: 0,
    items: [
      {
        id: "ordli_1",
        title: "EU 42",
        product_title: "Velocity Knit",
        product_handle: "velocity-knit",
        variant_title: "EU 42",
        thumbnail: "https://cdn.example.com/velocity-knit.jpg",
        quantity: 1,
        unit_price: 429.99,
        total: 429.99,
        metadata: null,
        detail: { return_requested_quantity: 0, return_received_quantity: 0, return_dismissed_quantity: 0, written_off_quantity: 0 },
      },
    ],
    shipping_address: {
      first_name: "Ada",
      last_name: "Nowak",
      address_1: "Prosta 1",
      address_2: "",
      city: "Warszawa",
      postal_code: "00-950",
      country_code: "pl",
      phone: "",
    },
    shipping_methods: [{ name: "Standard courier" }],
    ...overrides,
  };
}
