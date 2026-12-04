import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/lib/store/adapters/medusa/client";
import { createMedusaCustomerSource, readJwtExpiry } from "@/lib/store/adapters/medusa/customer";
import { createMockCustomerSource } from "@/lib/store/adapters/mock/customer";
import type { CustomerSource } from "@/lib/store/contracts";
import type { CustomerAddressInput } from "@/lib/store/types";
import { createFakeMedusaAccount, fakeJwt, fakeOrder, NOW_SECONDS } from "./fake-medusa-account";

const PK = "pk_test";
const ADDRESS: CustomerAddressInput = {
  name: "Home",
  firstName: "Ada",
  lastName: "Nowak",
  address1: "Prosta 1",
  address2: null,
  city: "Warszawa",
  postalCode: "00-950",
  countryCode: "pl",
  phone: null,
  isDefaultShipping: true,
};

function setup() {
  const fake = createFakeMedusaAccount();
  const source = createMedusaCustomerSource(createMedusaClient({ backendUrl: "http://medusa.test", publishableKey: PK, fetch: fake.fetch }));
  return { fake, source };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("readJwtExpiry", () => {
  it("reads exp (s → ms); token without exp / non-JWT → null", () => {
    expect(readJwtExpiry(fakeJwt({ exp: NOW_SECONDS }))).toBe(NOW_SECONDS * 1000);
    expect(readJwtExpiry(fakeJwt({ sub: "x" }))).toBeNull();
    expect(readJwtExpiry("not-a-jwt")).toBeNull();
    expect(readJwtExpiry("a.%%%.c")).toBeNull();
  });
});

describe("MedusaCustomerSource", () => {
  it("login: token as a session with an expiry time, no Authorization in the login request", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    const session = await source.login({ email: "ada@example.com", password: "correct-horse" });
    expect(session.token.split(".")).toHaveLength(3);
    expect(session.expiresAt).toBe((NOW_SECONDS + 86_400) * 1000);
    expect(fake.calls[0]).toMatchObject({ method: "POST", path: "/auth/customer/emailpass", authorization: null, publishableKey: PK });
  });

  it("wrong password and nonexistent account → the same unauthorized code", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    await expect(source.login({ email: "ada@example.com", password: "wrong-pass" })).rejects.toMatchObject({ code: "unauthorized" });
    await expect(source.login({ email: "nobody@example.com", password: "whatever1" })).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("MFA required by the backend → not_implemented (the storefront does not support it)", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("mfa@example.com", "correct-horse", { mfa: true });
    await expect(source.login({ email: "mfa@example.com", password: "correct-horse" })).rejects.toMatchObject({ code: "not_implemented" });
  });

  it("registration: identity → customer (registration token) → login", async () => {
    const { fake, source } = setup();
    const session = await source.register({ email: "new@example.com", password: "long-password", firstName: "Jan", lastName: "Kowalski" });
    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /auth/customer/emailpass/register",
      "POST /store/customers",
      "POST /auth/customer/emailpass",
    ]);
    expect(fake.calls[1]?.authorization).toMatch(/^Bearer /);
    expect(fake.calls[1]?.body).toEqual({ email: "new@example.com", first_name: "Jan", last_name: "Kowalski" });
    const customer = await source.getCustomer(session.token);
    expect(customer).toEqual({ id: "cus_1", email: "new@example.com", firstName: "Jan", lastName: "Kowalski", phone: null });
  });

  it("registering an existing email → account_exists, without creating a customer", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    await expect(
      source.register({ email: "ada@example.com", password: "long-password", firstName: "A", lastName: "N" }),
    ).rejects.toMatchObject({ code: "account_exists" });
    expect(fake.calls.some((call) => call.path === "/store/customers")).toBe(false);
  });

  it("profile: read and write with the customer token and publishable key", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    const updated = await source.updateProfile(token, { firstName: "Adrianna", lastName: "Nowak", phone: "+48 600 100 200" });
    expect(updated).toMatchObject({ firstName: "Adrianna", phone: "+48 600 100 200", email: "ada@example.com" });
    const last = fake.calls.at(-1);
    expect(last).toMatchObject({ method: "POST", path: "/store/customers/me", authorization: `Bearer ${token}`, publishableKey: PK });
    expect(last?.body).toEqual({ first_name: "Adrianna", last_name: "Nowak", phone: "+48 600 100 200" });
  });

  it("expired / invalid session → unauthorized", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    fake.revoked.add(token);
    await expect(source.getCustomer(token)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(source.listOrders(token, { limit: 10, offset: 0 })).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("address book: add, edit, default, delete", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });

    let list = await source.createAddress(token, ADDRESS);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Home", city: "Warszawa", countryCode: "pl", isDefaultShipping: true, address2: null });
    expect(fake.calls.find((call) => call.path === "/store/customers/me/addresses" && call.method === "POST")?.body).toMatchObject({
      address_name: "Home",
      address_1: "Prosta 1",
      country_code: "pl",
      is_default_shipping: true,
    });

    list = await source.createAddress(token, { ...ADDRESS, name: "Work", address1: "Biurowa 5", isDefaultShipping: true });
    expect(list.map((address) => [address.name, address.isDefaultShipping])).toEqual([
      ["Home", false],
      ["Work", true],
    ]);

    const home = list.find((address) => address.name === "Home");
    if (!home) throw new Error("missing address");
    list = await source.updateAddress(token, home.id, { ...ADDRESS, city: "Kraków", postalCode: "30-001" });
    expect(list.find((address) => address.id === home.id)).toMatchObject({ city: "Kraków", isDefaultShipping: true });

    list = await source.deleteAddress(token, home.id);
    expect(list.map((address) => address.name)).toEqual(["Work"]);
    await expect(source.deleteAddress(token, "addr_missing")).rejects.toMatchObject({ code: "not_found" });
  });

  it("an incomplete address from the backend is skipped (unusable in Checkout)", async () => {
    const { fake, source } = setup();
    const customerId = fake.seedCustomer("ada@example.com", "correct-horse");
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    await source.createAddress(token, ADDRESS);
    await fake.fetch("http://medusa.test/store/customers/me/addresses", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ address_name: "Partial", city: "Gdańsk" }),
    });
    expect(customerId).toBe("cus_1");
    expect((await source.listAddresses(token)).map((address) => address.name)).toEqual(["Home"]);
  });

  it("address book countries = union of region countries, no duplicates", async () => {
    const { source } = setup();
    expect(await source.listCountries()).toEqual([
      { code: "de", name: "Germany" },
      { code: "pl", name: "Poland" },
    ]);
  });

  it("order list: own orders only, newest first, pagination, statuses and amounts in minor units", async () => {
    const { fake, source } = setup();
    const customerId = fake.seedCustomer("ada@example.com", "correct-horse");
    fake.orders.push(
      fakeOrder({ id: "order_old", customer_id: customerId, display_id: 1001, created_at: "2026-10-01T10:00:00.000Z" }),
      fakeOrder({ id: "order_new", customer_id: customerId, display_id: 1002, created_at: "2026-11-01T10:00:00.000Z", fulfillment_status: "shipped" }),
      fakeOrder({ id: "order_other", customer_id: "cus_other", display_id: 1003 }),
    );
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    const page = await source.listOrders(token, { limit: 1, offset: 0 });
    expect(page.count).toBe(2);
    expect(page.orders).toEqual([
      {
        id: "order_new",
        displayId: "#1002",
        createdAt: "2026-11-01T10:00:00.000Z",
        status: "pending",
        fulfillmentStatus: "shipped",
        paymentStatus: "captured",
        total: { amount: 44499, currencyCode: "pln" },
        itemCount: 1,
      },
    ]);
    const call = fake.calls.at(-1);
    expect(call?.authorization).toBe(`Bearer ${token}`);
    expect(new URLSearchParams(call?.search).get("order")).toBe("-created_at");
    expect(new URLSearchParams(call?.search).get("fields")).toContain("+payment_status");
  });

  it("order details: line items, 3D design, returns, totals; unknown status → unknown", async () => {
    const { fake, source } = setup();
    const customerId = fake.seedCustomer("ada@example.com", "correct-horse");
    const order = fakeOrder({ id: "order_1", customer_id: customerId, status: "something_new", payment_status: "partially_refunded" });
    const item = order.items[0];
    if (item) item["detail"] = { return_requested_quantity: 0, return_received_quantity: 1, return_dismissed_quantity: 0, written_off_quantity: 0 };
    fake.orders.push(order);
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });

    const detail = await source.getOrder(token, "order_1");
    expect(detail).toMatchObject({
      id: "order_1",
      status: "unknown",
      paymentStatus: "partially_refunded",
      subtotal: { amount: 42999, currencyCode: "pln" },
      shippingTotal: { amount: 1500, currencyCode: "pln" },
      shippingMethods: ["Standard courier"],
      shippingAddress: { city: "Warszawa", postalCode: "00-950", address2: null },
    });
    expect(detail.items[0]).toMatchObject({ productTitle: "Velocity Knit", quantity: 1, returns: { requested: 0, received: 1, dismissed: 0 } });
    // Details without a token (public endpoint), ownership checked through `customer_id`.
    const orderCall = fake.calls.find((call) => call.path === "/store/orders/order_1");
    expect(orderCall?.authorization).toBeNull();
    expect(new URLSearchParams(orderCall?.search).get("fields")).toContain("+customer_id");
  });

  it("someone else's, guest and nonexistent order → not_found", async () => {
    const { fake, source } = setup();
    fake.seedCustomer("ada@example.com", "correct-horse");
    fake.orders.push(fakeOrder({ id: "order_other", customer_id: "cus_other" }), fakeOrder({ id: "order_guest", customer_id: null }));
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    await expect(source.getOrder(token, "order_other")).rejects.toMatchObject({ code: "not_found" });
    await expect(source.getOrder(token, "order_guest")).rejects.toMatchObject({ code: "not_found" });
    await expect(source.getOrder(token, "order_missing")).rejects.toMatchObject({ code: "not_found" });
  });

  it("orders with line items (returns) and cart assignment", async () => {
    const { fake, source } = setup();
    const customerId = fake.seedCustomer("ada@example.com", "correct-horse");
    fake.orders.push(fakeOrder({ id: "order_1", customer_id: customerId }));
    const { token } = await source.login({ email: "ada@example.com", password: "correct-horse" });
    const orders = await source.listOrdersWithItems(token, 100);
    expect(orders.map((order) => order.items.length)).toEqual([1]);
    expect(new URLSearchParams(fake.calls.at(-1)?.search).get("fields")).toContain("*items.detail");

    await source.attachCart(token, "cart_123");
    expect(fake.cartOwners.get("cart_123")).toBe(customerId);
    expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/store/carts/cart_123/customer", authorization: `Bearer ${token}` });
  });

  it("401 without a customer token (e.g. a bad publishable key) is a configuration error, not a login prompt", async () => {
    const client = createMedusaClient({
      backendUrl: "http://medusa.test",
      publishableKey: "pk_wrong",
      fetch: async () => new Response(JSON.stringify({ type: "unauthorized" }), { status: 401 }),
    });
    await expect(client.request("GET", "/store/products")).rejects.toMatchObject({ code: "backend_error" });
    await expect(client.request("GET", "/store/customers/me", undefined, { bearer: "t" })).rejects.toMatchObject({ code: "unauthorized" });
  });
});

describe("MockCustomerSource", () => {
  it("accounts unavailable: available = false, every method → not_configured", async () => {
    const source: CustomerSource = createMockCustomerSource();
    expect(source.available).toBe(false);
    const calls: Promise<unknown>[] = [
      source.login({ email: "a@b.co", password: "x" }),
      source.register({ email: "a@b.co", password: "x", firstName: "A", lastName: "B" }),
      source.getCustomer("t"),
      source.updateProfile("t", { firstName: "A", lastName: "B", phone: null }),
      source.listAddresses("t"),
      source.createAddress("t", ADDRESS),
      source.updateAddress("t", "a", ADDRESS),
      source.deleteAddress("t", "a"),
      source.listCountries(),
      source.listOrders("t", { limit: 1, offset: 0 }),
      source.listOrdersWithItems("t", 1),
      source.getOrder("t", "o"),
      source.attachCart("t", "c"),
    ];
    for (const call of calls) await expect(call).rejects.toMatchObject({ code: "not_configured" });
  });
});
