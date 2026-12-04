/**
 * Medusa Store API v2 mock (cart and checkout) for contract tests —
 * without a running backend. Responds in the shape from the Store API documentation:
 * `{ cart }` with line items (`unit_price`, `total`, `metadata`…), region,
 * address, shipping methods and totals (`item_total`, `shipping_total`, `total`)
 * in the major currency unit; `{ shipping_options }`, `{ payment_providers }`.
 *
 * Stage 18: payment collections (idempotent per cart), payment sessions,
 * `POST /store/carts/{id}/complete` (`{ type: "order" }` or `{ type: "cart",
 * error }`) and `GET /store/orders/{id}` — as in Medusa v2 verified live.
 */

export interface FakeShippingOption {
  id: string;
  name: string;
  description: string;
  price_type: "flat" | "calculated";
  /** For `flat`; for `calculated` — the price returned by `/calculate`. */
  amount: number;
  countries: string[];
  insufficient_inventory?: boolean;
}

/** The same options and prices as `shipping-options.json` — the contract compares both adapters. */
export const FAKE_SHIPPING_OPTIONS: FakeShippingOption[] = [
  { id: "so_parcel_locker", name: "Parcel locker", description: "Pick up from a 24/7 parcel locker in 1–2 business days.", price_type: "flat", amount: 9.99, countries: ["pl"] },
  { id: "so_courier_standard", name: "Standard courier", description: "Door-to-door delivery in 2–4 business days.", price_type: "flat", amount: 14.99, countries: ["pl", "cz", "de", "lt", "sk"] },
  { id: "so_courier_express", name: "Express courier", description: "Next business day when you order by 2 pm.", price_type: "flat", amount: 29.99, countries: ["pl", "de"] },
  { id: "so_same_day_warsaw", name: "Same-day courier (Warsaw)", description: "Delivered the same evening from our Warsaw store.", price_type: "flat", amount: 39, countries: ["pl"], insufficient_inventory: true },
];

const FAKE_REGION = {
  id: "reg_eu_pl",
  name: "Poland & Central Europe",
  currency_code: "pln",
  countries: [
    { iso_2: "pl", display_name: "Poland" },
    { iso_2: "cz", display_name: "Czechia" },
    { iso_2: "de", display_name: "Germany" },
    { iso_2: "lt", display_name: "Lithuania" },
    { iso_2: "sk", display_name: "Slovakia" },
  ],
};

export const FAKE_PAYMENT_PROVIDERS = ["pp_stripe_stripe", "pp_stripe-blik_stripe", "pp_stripe-przelewy24_stripe", "pp_system_default"];

export interface FakeVariant {
  productId: string;
  productTitle: string;
  productHandle: string;
  variantTitle: string;
  /** Price in the major unit (as in Medusa v2). */
  price: number;
  stock: number;
  options?: Record<string, string>;
}

interface FakeItem {
  id: string;
  variant_id: string;
  quantity: number;
  metadata: Record<string, unknown> | null;
}

interface FakeCart {
  id: string;
  items: FakeItem[];
  completed_at: string | null;
  email: string | null;
  shipping_address: Record<string, unknown> | null;
  shipping_option_id: string | null;
  payment_collection_id: string | null;
}

export interface FakeMedusaOptions {
  /** `complete` returns `{ type: "cart", error }` instead of an order (e.g. a rejected payment). */
  rejectCompletion?: boolean;
}

export interface FakeCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeMedusa {
  fetch: typeof fetch;
  calls: FakeCall[];
  carts: Map<string, FakeCart>;
  /** Payment sessions per collection (provider identifiers). */
  paymentSessions: Map<string, string[]>;
  orders: Map<string, Record<string, unknown>>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createFakeMedusa(
  variants: Record<string, FakeVariant>,
  shippingOptions: FakeShippingOption[] = FAKE_SHIPPING_OPTIONS,
  options: FakeMedusaOptions = {},
): FakeMedusa {
  const carts = new Map<string, FakeCart>();
  const paymentSessions = new Map<string, string[]>();
  const orders = new Map<string, Record<string, unknown>>();
  /** Order per completed cart (a repeated `complete` returns the same one). */
  const orderByCart = new Map<string, string>();
  const calls: FakeCall[] = [];
  let sequence = 0;

  function serialize(cart: FakeCart) {
    const items = cart.items.map((item) => {
      const variant = variants[item.variant_id];
      if (!variant) throw new Error(`unknown variant ${item.variant_id}`);
      return {
        id: item.id,
        title: variant.variantTitle,
        product_id: variant.productId,
        product_title: variant.productTitle,
        product_handle: variant.productHandle,
        variant_id: item.variant_id,
        variant_title: variant.variantTitle,
        variant_option_values: variant.options ?? null,
        thumbnail: `https://cdn.example.com/${variant.productHandle}.jpg`,
        quantity: item.quantity,
        unit_price: variant.price,
        total: variant.price * item.quantity,
        metadata: item.metadata,
      };
    });
    const itemTotal = items.reduce((sum, item) => sum + item.total, 0);
    const method = shippingOptions.find((option) => option.id === cart.shipping_option_id);
    const shippingTotal = method?.amount ?? 0;
    return {
      id: cart.id,
      currency_code: "pln",
      completed_at: cart.completed_at,
      email: cart.email,
      region: FAKE_REGION,
      shipping_address: cart.shipping_address,
      shipping_methods: method ? [{ id: `casm_${method.id}`, shipping_option_id: method.id, name: method.name, amount: method.amount }] : [],
      items,
      item_total: itemTotal,
      shipping_total: shippingTotal,
      total: Math.round((itemTotal + shippingTotal) * 100) / 100,
    };
  }

  function optionsFor(cart: FakeCart): FakeShippingOption[] {
    const country = cart.shipping_address?.["country_code"];
    return typeof country === "string" ? shippingOptions.filter((option) => option.countries.includes(country)) : [];
  }

  function serializeOption(option: FakeShippingOption, calculated = false) {
    return {
      id: option.id,
      name: option.name,
      price_type: option.price_type,
      // For `calculated` the list gives an unreliable amount (as in the docs) — the real one comes from `/calculate`.
      amount: option.price_type === "flat" || calculated ? option.amount : 0,
      provider_id: "manual_manual",
      insufficient_inventory: option.insufficient_inventory ?? false,
      type: { id: `type_${option.id}`, label: option.name, description: option.description, code: option.id },
      data: {},
    };
  }

  function addItem(cart: FakeCart, raw: unknown): Response | null {
    if (!isRecord(raw) || typeof raw["variant_id"] !== "string" || typeof raw["quantity"] !== "number") {
      return json({ type: "invalid_data", message: "bad item" }, 400);
    }
    const variant = variants[raw["variant_id"]];
    if (!variant) return json({ type: "not_found", message: "Variant not found" }, 404);
    if (raw["quantity"] > variant.stock) return json({ type: "not_allowed", message: "Insufficient inventory" }, 400);
    const metadata = isRecord(raw["metadata"]) ? raw["metadata"] : null;
    cart.items.push({ id: `item_${++sequence}`, variant_id: raw["variant_id"], quantity: raw["quantity"], metadata });
    return null;
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => (headers[key] = value));
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: `${url.pathname}${url.search}`, headers, body });

    if (headers["x-publishable-api-key"] !== "pk_test") return json({ message: "Unauthorized" }, 401);
    const segments = url.pathname.split("/").filter(Boolean); // store, carts, id, line-items, lineId

    if (segments[1] === "regions" && method === "GET" && segments.length === 2) {
      return json({ regions: [{ id: FAKE_REGION.id }], count: 1, offset: 0, limit: 50 });
    }
    if (segments[1] === "payment-providers" && method === "GET") {
      if (url.searchParams.get("region_id") !== FAKE_REGION.id) return json({ type: "invalid_data" }, 400);
      return json({ payment_providers: FAKE_PAYMENT_PROVIDERS.map((id) => ({ id })), count: FAKE_PAYMENT_PROVIDERS.length, offset: 0, limit: 20 });
    }
    if (segments[1] === "shipping-options") {
      const optionCart = carts.get(method === "GET" ? (url.searchParams.get("cart_id") ?? "") : isRecord(body) ? String(body["cart_id"]) : "");
      if (!optionCart) return json({ type: "invalid_data", message: "cart_id is required" }, 400);
      if (method === "GET" && segments.length === 2) {
        return json({ shipping_options: optionsFor(optionCart).map((option) => serializeOption(option)) });
      }
      const option = optionsFor(optionCart).find((candidate) => candidate.id === segments[2]);
      if (method === "POST" && segments[3] === "calculate" && option) return json({ shipping_option: serializeOption(option, true) });
      return json({ type: "not_found" }, 404);
    }
    if (segments[1] === "payment-collections" && method === "POST") {
      if (segments.length === 2) {
        const collectionCart = carts.get(isRecord(body) ? String(body["cart_id"]) : "");
        if (!collectionCart) return json({ type: "not_found", message: "Cart not found" }, 404);
        collectionCart.payment_collection_id ??= `pay_col_${++sequence}`;
        const id = collectionCart.payment_collection_id;
        return json({ payment_collection: { id, currency_code: "pln", amount: serialize(collectionCart).total, payment_sessions: [] } });
      }
      if (segments[3] === "payment-sessions" && segments.length === 4) {
        const collectionId = segments[2] ?? "";
        const providerId = isRecord(body) ? body["provider_id"] : undefined;
        if (![...carts.values()].some((candidate) => candidate.payment_collection_id === collectionId)) return json({ type: "not_found" }, 404);
        if (typeof providerId !== "string" || !FAKE_PAYMENT_PROVIDERS.includes(providerId)) return json({ type: "invalid_data" }, 400);
        // As in Medusa: the selected provider's session replaces the others.
        paymentSessions.set(collectionId, [providerId]);
        return json({ payment_collection: { id: collectionId, payment_sessions: [{ id: `payses_${++sequence}`, provider_id: providerId, status: "pending" }] } });
      }
      return json({ type: "not_found" }, 404);
    }
    if (segments[1] === "orders" && method === "GET" && segments.length === 3) {
      const order = orders.get(segments[2] ?? "");
      return order ? json({ order }) : json({ type: "not_found", message: "Order id not found" }, 404);
    }
    if (segments[1] !== "carts") return json({ message: "Not found" }, 404);

    if (method === "POST" && segments.length === 2) {
      // As in Medusa: unknown region → error; without `region_id` — the store's default region.
      if (isRecord(body) && body["region_id"] !== undefined && body["region_id"] !== FAKE_REGION.id) {
        return json({ type: "invalid_data", message: "Region not found" }, 400);
      }
      const cart: FakeCart = {
        id: `cart_${++sequence}`,
        items: [],
        completed_at: null,
        email: null,
        shipping_address: null,
        shipping_option_id: null,
        payment_collection_id: null,
      };
      const items = isRecord(body) && Array.isArray(body["items"]) ? body["items"] : [];
      for (const item of items) {
        const error = addItem(cart, item);
        if (error) return error;
      }
      carts.set(cart.id, cart);
      return json({ cart: serialize(cart) });
    }

    const cart = carts.get(segments[2] ?? "");
    if (!cart) return json({ type: "not_found", message: "Cart not found" }, 404);

    if (method === "GET" && segments.length === 3) return json({ cart: serialize(cart) });
    if (method === "POST" && segments.length === 3) {
      if (!isRecord(body)) return json({ type: "invalid_data" }, 400);
      if (typeof body["email"] === "string") cart.email = body["email"];
      const address = body["shipping_address"];
      if (isRecord(address)) {
        if (!FAKE_REGION.countries.some((country) => country.iso_2 === address["country_code"])) {
          return json({ type: "invalid_data", message: "Country is not in region" }, 400);
        }
        cart.shipping_address = address;
        // As in Medusa: a shipping method invalid for the new address is removed.
        if (!optionsFor(cart).some((option) => option.id === cart.shipping_option_id)) cart.shipping_option_id = null;
      }
      return json({ cart: serialize(cart) });
    }
    if (method === "POST" && segments[3] === "shipping-methods") {
      const optionId = isRecord(body) ? body["option_id"] : undefined;
      const option = optionsFor(cart).find((candidate) => candidate.id === optionId);
      if (!option || option.insufficient_inventory) return json({ type: "invalid_data", message: "Shipping option not available" }, 400);
      cart.shipping_option_id = option.id;
      return json({ cart: serialize(cart) });
    }
    if (method === "POST" && segments[3] === "complete" && segments.length === 4) {
      const existing = orderByCart.get(cart.id);
      if (existing) return json({ type: "order", order: orders.get(existing) });
      const sessions = cart.payment_collection_id ? (paymentSessions.get(cart.payment_collection_id) ?? []) : [];
      if (sessions.length === 0) return json({ type: "invalid_data", message: "Payment collection has not been initiated for cart" }, 400);
      if (!cart.shipping_option_id) return json({ type: "invalid_data", message: "No shipping method selected" }, 400);
      if (options.rejectCompletion) {
        return json({ type: "cart", cart: serialize(cart), error: { type: "payment_authorization_error", message: "Payment authorization failed for ada.nowak@example.com" } });
      }
      const snapshot = serialize(cart);
      const id = `order_${++sequence}`;
      const order = {
        id,
        display_id: orders.size + 1001,
        status: "pending",
        payment_status: "authorized",
        fulfillment_status: "not_fulfilled",
        created_at: "2026-12-03T12:00:00.000Z",
        currency_code: snapshot.currency_code,
        email: snapshot.email,
        shipping_address: snapshot.shipping_address,
        shipping_methods: snapshot.shipping_methods,
        items: snapshot.items,
        item_total: snapshot.item_total,
        shipping_total: snapshot.shipping_total,
        tax_total: 0,
        discount_total: 0,
        total: snapshot.total,
      };
      orders.set(id, order);
      orderByCart.set(cart.id, id);
      cart.completed_at = order.created_at;
      return json({ type: "order", order });
    }
    if (method === "POST" && segments.length === 4) {
      const error = addItem(cart, body);
      return error ?? json({ cart: serialize(cart) });
    }
    const item = cart.items.find((candidate) => candidate.id === segments[4]);
    if (!item) return json({ type: "not_found", message: "Line item not found" }, 404);
    if (method === "POST" && segments.length === 5) {
      const quantity = isRecord(body) ? body["quantity"] : undefined;
      const variant = variants[item.variant_id];
      if (typeof quantity !== "number" || !variant) return json({ type: "invalid_data" }, 400);
      if (quantity > variant.stock) return json({ type: "not_allowed", message: "Insufficient inventory" }, 400);
      item.quantity = quantity;
      return json({ cart: serialize(cart) });
    }
    if (method === "DELETE" && segments.length === 5) {
      cart.items = cart.items.filter((candidate) => candidate.id !== item.id);
      return json({ id: item.id, object: "line-item", deleted: true, parent: { id: cart.id } });
    }
    return json({ message: "Not found" }, 404);
  };

  return { fetch: fetchImpl, calls, carts, paymentSessions, orders };
}

/** The same variants as in the mock data — the contract compares both adapters on identical prices. */
export const FAKE_VARIANTS: Record<string, FakeVariant> = {
  "variant_urban-runner_grape-teal_41": {
    productId: "prod_urban_runner",
    productTitle: "Urban Runner",
    productHandle: "urban-runner",
    variantTitle: "Grape / Teal / EU 41",
    price: 429,
    stock: 8,
    options: { Color: "Grape / Teal", Size: "41" },
  },
  "variant_urban-runner_grape-teal_45": {
    productId: "prod_urban_runner",
    productTitle: "Urban Runner",
    productHandle: "urban-runner",
    variantTitle: "Grape / Teal / EU 45",
    price: 429,
    stock: 3,
    options: { Color: "Grape / Teal", Size: "45" },
  },
  "variant_care-kit_default": {
    productId: "prod_care_kit",
    productTitle: "Care Kit",
    productHandle: "care-kit",
    variantTitle: "Default variant",
    price: 89,
    stock: 14,
  },
};
