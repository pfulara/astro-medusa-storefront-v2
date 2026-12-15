import type { CheckoutController, CheckoutSnapshot, OrderDecision, StepResult } from "@/lib/checkout/controller";
import type { CheckoutField, CheckoutFormValues } from "@/lib/store/checkout/details";
import { CHECKOUT_FIELDS, OPTIONAL_CHECKOUT_FIELDS } from "@/lib/store/checkout/details";
import { ToolInput } from "../input";
import type { WebMcpTool } from "../register";
import { plainText, plainTextOrNull, toolError, type ToolResult } from "../result";
import { awaitingUserError, setAwaitingUser } from "../user-gate";
import { cartSummary } from "./cart";

/**
 * Checkout tools. They never return the customer's contact details or address —
 * only which fields are filled in. By default the order is placed by the customer in a
 * dialog on the page (`request_order_confirmation`); `place_order` replaces that tool
 * only when the store allows it (`WEBMCP_PLACE_ORDER`).
 */

const FIELD_NAMES: Record<CheckoutField, string> = {
  email: "email",
  firstName: "first_name",
  lastName: "last_name",
  address1: "address1",
  address2: "address2",
  postalCode: "postal_code",
  city: "city",
  countryCode: "country_code",
  phone: "phone",
};

const FIELD_SCHEMA: Record<string, unknown> = {
  email: { type: "string" },
  first_name: { type: "string" },
  last_name: { type: "string" },
  address1: { type: "string", description: "Street and house number." },
  address2: { type: "string", description: "Apartment, suite, etc. Optional." },
  postal_code: { type: "string", description: "In the format of the chosen country." },
  city: { type: "string" },
  country_code: { type: "string", description: "Two-letter code from countries in get_checkout." },
  phone: { type: "string", description: "Optional." },
};

const DEMO_NOTE = "This is a demo store: the checkout ends with the summary and no order can be placed.";

type Step = "details" | "delivery" | "payment" | "ready";

function currentStep(snapshot: CheckoutSnapshot): Step {
  if (snapshot.editingDetails || !snapshot.view?.details) return "details";
  if (!snapshot.view.review) return "delivery";
  return snapshot.placesOrders && snapshot.selectedPayment === null ? "payment" : "ready";
}

function nextStep(step: Step, placesOrders: boolean, agentOrders: boolean): string {
  switch (step) {
    case "details":
      return "Call set_delivery_details with the missing fields. Ask the user for them, do not guess.";
    case "delivery":
      return "Call select_shipping_option.";
    case "payment":
      return "Call select_payment_method.";
    case "ready":
      if (!placesOrders) return DEMO_NOTE;
      return agentOrders
        ? "Summarize the items, delivery, payment and total for the user. Call place_order with this total only after they agree."
        : "Summarize the order for the user, then call request_order_confirmation with this total.";
  }
}

export function checkoutResult(snapshot: CheckoutSnapshot, agentOrders: boolean): ToolResult {
  const { view } = snapshot;
  if (snapshot.state === "empty") return toolError("cart_empty", "The bag is empty. Add a product with add_to_cart first.");
  if (!view || snapshot.state !== "ready") return toolError("checkout_unavailable", "The checkout could not be loaded. Try again in a moment.");
  const step = currentStep(snapshot);
  const missing = CHECKOUT_FIELDS.filter((field) => !snapshot.filledFields.includes(field) && !OPTIONAL_CHECKOUT_FIELDS.has(field));
  return {
    ok: true,
    step,
    next_step: nextStep(step, snapshot.placesOrders, agentOrders),
    ...(step === "details"
      ? {
          filled_fields: snapshot.filledFields.map((field) => FIELD_NAMES[field]),
          missing_fields: missing.map((field) => FIELD_NAMES[field]),
          countries: Object.fromEntries(view.countries.map((country) => [country.code, country.name])),
        }
      : {}),
    ...(step !== "details" && view.shipping.status === "ready"
      ? {
          shipping_options: view.shipping.options.map((option) => ({
            id: option.id,
            name: option.name,
            price: plainTextOrNull(option.price),
            available: option.available,
            selected: option.selected,
          })),
        }
      : {}),
    ...(snapshot.placesOrders
      ? {
          payment_methods: view.paymentMethods.map((method) => ({
            id: method.id,
            name: method.label,
            selected: method.id === snapshot.selectedPayment,
          })),
        }
      : {}),
    cart: cartSummary(view.cart),
    delivery_cost: plainTextOrNull(view.summary?.shipping ?? null),
    total: view.summary ? plainText(view.summary.total) : null,
    places_orders: snapshot.placesOrders,
  };
}

function stepError(result: Extract<StepResult, { ok: false }>): ToolResult {
  const { code, message, fieldErrors } = result.error;
  if (!fieldErrors) return toolError(code, message);
  const errors: Record<string, string> = {};
  for (const field of CHECKOUT_FIELDS) {
    const text = fieldErrors[field];
    if (text) errors[FIELD_NAMES[field]] = text;
  }
  return toolError(code, message, errors);
}

export function createCheckoutTools(checkout: CheckoutController): WebMcpTool[] {
  async function change(operation: () => StepResult | Promise<StepResult>): Promise<ToolResult> {
    const blocked = awaitingUserError();
    if (blocked) return blocked;
    await checkout.settled();
    const result = await operation();
    if (!result.ok) return stepError(result);
    // The only delivery option is selected automatically — the result should already include it.
    await checkout.settled();
    return checkoutResult(checkout.snapshot(), checkout.agentOrders);
  }

  const tools: WebMcpTool[] = [
    {
      name: "get_checkout",
      description:
        "Read the checkout: current step, missing fields, delivery and payment options, and totals. " +
        "Shows only which contact fields are filled in, not their values.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      execute: async (raw) => {
        ToolInput.read(raw, []);
        await checkout.settled();
        return checkoutResult(checkout.snapshot(), checkout.agentOrders);
      },
    },
    {
      name: "set_delivery_details",
      description:
        "Fill in and save the contact details and delivery address given by the user. Omitted fields keep the value already in the form, " +
        "so call it without arguments to accept details filled in from the user's account. Returns the next checkout step or an error for each invalid field.",
      inputSchema: { type: "object", properties: FIELD_SCHEMA, additionalProperties: false },
      execute: (raw) => {
        const input = ToolInput.read(raw, Object.values(FIELD_NAMES));
        const values: Partial<CheckoutFormValues> = {};
        for (const field of CHECKOUT_FIELDS) {
          const value = input.optionalText(FIELD_NAMES[field]);
          if (value !== null) values[field] = value;
        }
        return change(() => checkout.submitDetails(values));
      },
    },
    {
      name: "select_shipping_option",
      description: "Choose a delivery option. Available after the delivery details are saved. Returns the new total.",
      inputSchema: {
        type: "object",
        properties: { option_id: { type: "string", description: "id from shipping_options." } },
        required: ["option_id"],
        additionalProperties: false,
      },
      execute: (raw) => {
        const optionId = ToolInput.read(raw, ["option_id"]).text("option_id");
        return change(() => checkout.selectShipping(optionId));
      },
    },
  ];
  if (!checkout.placesOrders) return tools;

  return [
    ...tools,
    {
      name: "select_payment_method",
      description: "Choose a payment method. The store never asks for card details.",
      inputSchema: {
        type: "object",
        properties: { method_id: { type: "string", description: "id from payment_methods." } },
        required: ["method_id"],
        additionalProperties: false,
      },
      execute: (raw) => {
        const methodId = ToolInput.read(raw, ["method_id"]).text("method_id");
        return change(() => checkout.selectPayment(methodId));
      },
    },
    checkout.agentOrders ? placeOrderTool(checkout) : requestConfirmationTool(checkout),
  ];
}

const EXPECTED_TOTAL_SCHEMA = {
  type: "object",
  properties: { expected_total: { type: "string", description: "total from get_checkout that the user agreed to." } },
  required: ["expected_total"],
  additionalProperties: false,
};

/** Runs the last step with the other changes blocked, and describes the outcome. */
async function finishOrder(
  checkout: CheckoutController,
  raw: unknown,
  order: (expectedTotal: string) => Promise<OrderDecision>,
): Promise<ToolResult> {
  const expectedTotal = ToolInput.read(raw, ["expected_total"]).text("expected_total");
  const blocked = awaitingUserError();
  if (blocked) return blocked;
  setAwaitingUser(true);
  try {
    await checkout.settled();
    const decision = await order(expectedTotal);
    switch (decision.status) {
      case "placed":
        return { ok: true, status: "placed", order_number: decision.displayId, total: decision.total };
      case "declined":
        return { ok: true, status: "declined", message: "The user did not place the order. Ask what they would like to change." };
      case "cancelled":
        return { ok: true, status: "cancelled", message: "The request was cancelled and no order was placed." };
      case "failed":
        return toolError(decision.error.code, decision.error.message);
    }
  } finally {
    setAwaitingUser(false);
  }
}

function requestConfirmationTool(checkout: CheckoutController): WebMcpTool {
  return {
    name: "request_order_confirmation",
    description:
      "Ask the user to place the order. Opens a dialog with the items, address, payment and total, and waits for the user's decision; " +
      "the order is placed only when the user confirms in the dialog. Returns status placed, declined or cancelled.",
    inputSchema: EXPECTED_TOTAL_SCHEMA,
    annotations: { consequentialHint: true },
    execute: (raw, signal) => finishOrder(checkout, raw, (expectedTotal) => checkout.requestOrder(expectedTotal, signal)),
  };
}

function placeOrderTool(checkout: CheckoutController): WebMcpTool {
  return {
    name: "place_order",
    description:
      "Place the order now, with the delivery, payment method and address chosen in the checkout. This is a real, binding purchase and cannot be undone here. " +
      "Call it only after the user has seen the items, delivery, payment and total and explicitly agreed to buy. Returns the order number.",
    inputSchema: EXPECTED_TOTAL_SCHEMA,
    annotations: { consequentialHint: true },
    execute: (raw, signal) => finishOrder(checkout, raw, (expectedTotal) => checkout.placeOrder(expectedTotal, signal)),
  };
}
