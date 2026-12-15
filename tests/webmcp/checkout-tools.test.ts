import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckoutController, CheckoutSnapshot, OrderDecision } from "@/lib/checkout/controller";
import type { CheckoutView } from "@/lib/checkout/view";
import { parseAgentOrders } from "@/lib/webmcp/agent-orders";
import type { WebMcpTool } from "@/lib/webmcp/register";
import { createCheckoutTools } from "@/lib/webmcp/tools/checkout";
import { awaitingUserError, setAwaitingUser } from "@/lib/webmcp/user-gate";

const signal = new AbortController().signal;
const summary = { subtotal: "PLN 429.00", shipping: "PLN 15.00", total: "PLN 444.00" };
const details = { email: "ada@example.com", addressLines: ["Ada Nowak", "Prosta 1", "00-950 Warszawa"] };

const view: CheckoutView = {
  cart: { itemCount: 1, items: [], subtotal: summary.subtotal, total: summary.total },
  countries: [{ code: "pl", name: "Poland" }],
  form: null,
  details,
  shipping: { status: "ready", options: [{ id: "so_1", name: "Courier", description: null, price: "PLN 15.00", available: true, selected: true }] },
  paymentMethods: [{ id: "pp_system_default", label: "Manual payment", description: null }],
  summary,
  review: { details, shippingName: "Courier", shippingPrice: "PLN 15.00", summary },
};

function setup(overrides: Partial<CheckoutSnapshot> = {}, decision: OrderDecision = { status: "declined" }, agentOrders = false) {
  const snapshot: CheckoutSnapshot = {
    state: "ready",
    view,
    editingDetails: false,
    filledFields: ["email", "firstName"],
    selectedPayment: "pp_system_default",
    placesOrders: true,
    ...overrides,
  };
  const controller = {
    placesOrders: snapshot.placesOrders,
    agentOrders,
    settled: vi.fn(async () => undefined),
    snapshot: () => snapshot,
    submitDetails: vi.fn<CheckoutController["submitDetails"]>(async () => ({ ok: true })),
    selectShipping: vi.fn<CheckoutController["selectShipping"]>(async () => ({ ok: true })),
    selectPayment: vi.fn<CheckoutController["selectPayment"]>(() => ({ ok: true })),
    requestOrder: vi.fn<CheckoutController["requestOrder"]>(async () => decision),
    placeOrder: vi.fn<CheckoutController["placeOrder"]>(async () => decision),
  } satisfies CheckoutController;
  const tools = createCheckoutTools(controller);
  const run = async (name: string, input: unknown = {}) => {
    const tool: WebMcpTool | undefined = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.execute(input, signal);
  };
  return { controller, tools, run };
}

afterEach(() => setAwaitingUser(false));

describe("checkout tools", () => {
  it("demo mode: no payment and order tools, the result says where the demo ends", async () => {
    const { tools, run } = setup({ placesOrders: false });
    expect(tools.map((tool) => tool.name)).toEqual(["get_checkout", "set_delivery_details", "select_shipping_option"]);
    expect(await run("get_checkout")).toMatchObject({ ok: true, step: "ready", places_orders: false, next_step: expect.stringContaining("demo") });
  });

  it("get_checkout does not reveal contact details, in any step", async () => {
    for (const overrides of [{}, { editingDetails: true }]) {
      const text = JSON.stringify(await setup(overrides).run("get_checkout"));
      expect(text).not.toMatch(/ada|nowak|prosta|warszawa|00-950/i);
    }
    expect(await setup({ editingDetails: true }).run("get_checkout")).toMatchObject({
      step: "details",
      filled_fields: ["email", "first_name"],
      missing_fields: ["last_name", "address1", "postal_code", "city", "country_code"],
      countries: { pl: "Poland" },
    });
  });

  it("set_delivery_details passes only given fields and maps the field errors", async () => {
    const { controller, run } = setup();
    controller.submitDetails.mockResolvedValueOnce({
      ok: false,
      error: { code: "invalid_input", message: "Please check 1 field below.", fieldErrors: { postalCode: "Use 00-950." } },
    });
    expect(await run("set_delivery_details", { postal_code: "1", city: "Warszawa" })).toEqual({
      ok: false,
      error: { code: "invalid_input", message: "Please check 1 field below.", field_errors: { postal_code: "Use 00-950." } },
    });
    expect(controller.submitDetails).toHaveBeenCalledWith({ postalCode: "1", city: "Warszawa" });
  });

  it("empty and failed checkout → errors, not an empty view", async () => {
    expect(await setup({ state: "empty", view: null }).run("get_checkout")).toMatchObject({ ok: false, error: { code: "cart_empty" } });
    expect(await setup({ state: "error" }).run("get_checkout")).toMatchObject({ ok: false, error: { code: "checkout_unavailable" } });
  });

  it.each([
    [{ status: "placed", displayId: "#7", total: "PLN 444.00" }, { ok: true, status: "placed", order_number: "#7" }],
    [{ status: "declined" }, { ok: true, status: "declined" }],
    [{ status: "cancelled" }, { ok: true, status: "cancelled" }],
    [{ status: "failed", error: { code: "total_mismatch", message: "x" } }, { ok: false, error: { code: "total_mismatch" } }],
  ] satisfies [OrderDecision, object][])("request_order_confirmation reports the decision %j", async (decision, expected) => {
    const { controller, run } = setup({}, decision);
    expect(await run("request_order_confirmation", { expected_total: "PLN 444.00" })).toMatchObject(expected);
    expect(controller.requestOrder).toHaveBeenCalledWith("PLN 444.00", signal);
    expect(awaitingUserError()).toBeNull();
  });

  it("place_order replaces the confirmation only when the store allows it, never in demo mode", async () => {
    const placed: OrderDecision = { status: "placed", displayId: "#7", total: "PLN 444.00" };
    const names = (tools: WebMcpTool[]) => tools.map((tool) => tool.name);
    expect(names(setup().tools)).not.toContain("place_order");
    expect(names(setup({ placesOrders: false }, placed, true).tools)).not.toContain("place_order");

    const { controller, tools, run } = setup({}, placed, true);
    expect(names(tools)).not.toContain("request_order_confirmation");
    expect(tools.find((tool) => tool.name === "place_order")?.annotations).toEqual({ consequentialHint: true });
    expect(await run("get_checkout")).toMatchObject({ next_step: expect.stringContaining("only after they agree") });
    await expect(run("place_order")).rejects.toThrow(/"expected_total" is required/);
    expect(await run("place_order", { expected_total: "PLN 444.00" })).toMatchObject({ ok: true, status: "placed", order_number: "#7" });
    expect(controller.placeOrder).toHaveBeenCalledExactlyOnceWith("PLN 444.00", signal);
    expect(controller.requestOrder).not.toHaveBeenCalled();
  });

  it("the store setting: only an explicit “true” turns the customer's confirmation off", () => {
    for (const value of [undefined, "", "false", "1", "yes", "ture"]) expect(parseAgentOrders(value), String(value)).toBe(false);
    for (const value of ["true", " TRUE "]) expect(parseAgentOrders(value)).toBe(true);
  });

  it("other changes wait for the user's decision; a second request does not release the lock", async () => {
    const { controller, run } = setup();
    let decide: (decision: OrderDecision) => void = () => undefined;
    controller.requestOrder.mockImplementationOnce(() => new Promise((resolve) => (decide = resolve)));
    const pending = run("request_order_confirmation", { expected_total: "PLN 444.00" });
    await vi.waitFor(() => expect(controller.requestOrder).toHaveBeenCalled());
    for (const [name, input] of [
      ["request_order_confirmation", { expected_total: "PLN 444.00" }],
      ["select_shipping_option", { option_id: "so_1" }],
      ["set_delivery_details", { city: "Gdynia" }],
    ] as const) {
      expect(await run(name, input)).toMatchObject({ ok: false, error: { code: "awaiting_user" } });
    }
    expect(controller.submitDetails).not.toHaveBeenCalled();
    decide({ status: "declined" });
    expect(await pending).toMatchObject({ status: "declined" });
  });
});
