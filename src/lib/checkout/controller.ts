import type { CheckoutView } from "./view";
import type { CheckoutField, CheckoutFieldErrors, CheckoutFormValues } from "@/lib/store/checkout/details";

/**
 * Checkout operations for other modules (WebMCP tools). They go through the same
 * code as the controls on the page, so the customer sees every change.
 */

export interface CheckoutProblem {
  code: string;
  message: string;
  fieldErrors?: CheckoutFieldErrors;
}

export type StepResult = { ok: true } | { ok: false; error: CheckoutProblem };

export interface CheckoutSnapshot {
  state: "loading" | "empty" | "error" | "ready";
  view: CheckoutView | null;
  /** The details form is open, so the later steps are locked. */
  editingDetails: boolean;
  /** Names of the filled-in fields — without the values (personal data). */
  filledFields: CheckoutField[];
  selectedPayment: string | null;
  placesOrders: boolean;
}

export type OrderDecision =
  | { status: "placed"; displayId: string; total: string }
  | { status: "declined" }
  | { status: "cancelled" }
  | { status: "failed"; error: CheckoutProblem };

export interface CheckoutController {
  readonly placesOrders: boolean;
  /** The store lets an agent place the order itself (`WEBMCP_PLACE_ORDER`). */
  readonly agentOrders: boolean;
  /** Waits for the first load and for automatic steps in progress. */
  settled(): Promise<void>;
  snapshot(): CheckoutSnapshot;
  /** Omitted fields keep the value from the form (e.g. filled in from the account). */
  submitDetails(values: Partial<CheckoutFormValues>): Promise<StepResult>;
  selectShipping(optionId: string): Promise<StepResult>;
  selectPayment(methodId: string): StepResult;
  /** Asks the customer; the order is placed only after their click. */
  requestOrder(expectedTotal: string, signal: AbortSignal): Promise<OrderDecision>;
  /** Places the order without asking on the page; only with `agentOrders`. */
  placeOrder(expectedTotal: string, signal: AbortSignal): Promise<OrderDecision>;
}
