import { afterEach, describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/lib/store/adapters/medusa/client";
import { createMedusaCustomerSource } from "@/lib/store/adapters/medusa/customer";
import { createStoreSources } from "@/lib/store/factory";
import { readOrders } from "@/lib/webmcp/server/orders";
import { createAccountTools } from "@/lib/webmcp/tools/account";
import { createFakeMedusaAccount, fakeOrder } from "../account/fake-medusa-account";

async function setup() {
  const fake = createFakeMedusaAccount();
  const customer = createMedusaCustomerSource(createMedusaClient({ backendUrl: "http://medusa.test", publishableKey: "pk", fetch: fake.fetch }));
  const sources = { ...createStoreSources({ mode: "mock" }), customer };
  const id = fake.seedCustomer("ada@example.com", "correct-horse");
  fake.orders.push(fakeOrder({ id: "order_1", customer_id: id }), fakeOrder({ id: "order_other", customer_id: "cus_99", display_id: 2002 }));
  const { token } = await customer.login({ email: "ada@example.com", password: "correct-horse" });
  const read = (query: string, session: string | null = token) =>
    readOrders({ params: new URLSearchParams(query), token: session, locale: "en", sources });
  return { read, expireSession: () => fake.revoked.add(token) };
}

const PERSONAL = /ada|nowak|prosta|warszawa|00-950/i;

afterEach(() => vi.restoreAllMocks());

describe("readOrders", () => {
  it("lists only the customer's own orders, without personal data", async () => {
    const { read } = await setup();
    const { status, body } = await read("page=1");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      count: 1,
      orders: [{ order_id: "order_1", number: "#1001", date: "2026-11-02", status: "Delivered", payment: "Paid", total: "PLN 444.99" }],
    });
    expect(JSON.stringify(body)).not.toMatch(PERSONAL);
  });

  it("order details: items and costs, without the address", async () => {
    const { body } = await (await setup()).read("id=order_1");
    expect(body).toMatchObject({ ok: true, items: [{ title: "Velocity Knit", quantity: 1 }], delivery_cost: "PLN 15.00" });
    expect(JSON.stringify(body)).not.toMatch(PERSONAL);
  });

  it("someone else's or malformed id → 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { read } = await setup();
    for (const id of ["order_other", "../customers/me", ""]) expect((await read(`id=${encodeURIComponent(id)}`)).status).toBe(404);
  });

  it("no session, an expired session and demo mode → 401 with a hint to sign in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { read, expireSession } = await setup();
    expect((await read("page=1", null)).status).toBe(401);
    expireSession();
    expect(await read("page=1")).toMatchObject({ status: 401, body: { error: { message: expect.stringContaining("sign_in") } } });
    const demo = await readOrders({ params: new URLSearchParams(), token: "x", locale: "en", sources: createStoreSources({ mode: "mock" }) });
    expect(demo.status).toBe(401);
  });
});

describe("get_orders", () => {
  it("builds the endpoint address", async () => {
    const read = vi.fn(async () => ({ ok: true as const }));
    const [tool] = createAccountTools(read);
    const { signal } = new AbortController();
    await tool?.execute({}, signal);
    await tool?.execute({ order_id: "order_1" }, signal);
    expect(read.mock.calls).toEqual([["/api/account/orders?page=1", signal], ["/api/account/orders?id=order_1", signal]]);
    await expect(tool?.execute({ order_id: "a", page: 2 }, signal)).rejects.toThrow(/either/);
  });
});
