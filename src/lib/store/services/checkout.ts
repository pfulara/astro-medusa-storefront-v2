import type { CheckoutResult, CheckoutTokens, StoreSources } from "../contracts";
import {
  readFormValues,
  validateCheckoutDetails,
  type CheckoutFieldErrors,
} from "../checkout/details";
import { StoreError } from "../errors";
import { getStoreSources } from "../factory";
import { isJsonObject } from "../validation";
import type { Checkout, CheckoutData, CustomerOrder, PlacedOrder } from "../types";

/**
 * Checkout services — shared by both modes. Customer data validation
 * (field format and the cart region's country) happens here, before the adapter.
 * Shipping options, prices and totals come from the adapter (in `medusa` mode — from the backend).
 *
 * In `mock` mode checkout ends at `prepareCheckout` (demo). In `medusa`
 * mode `placeOrder` places an order with the backend's payment provider (stage 18).
 */

/** Invalid form data — per-field messages for the UI. */
export class CheckoutValidationError extends StoreError {
  readonly fieldErrors: CheckoutFieldErrors;

  constructor(fieldErrors: CheckoutFieldErrors) {
    // Technical message without field values (personal data does not reach logs).
    super("invalid_input", `Checkout details are invalid: ${Object.keys(fieldErrors).join(", ")}`);
    this.name = "CheckoutValidationError";
    this.fieldErrors = fieldErrors;
  }
}

export function getCheckoutPersistence(sources: StoreSources = getStoreSources()): "client" | "server" {
  return sources.checkout.persistence;
}

export function loadCheckout(tokens: CheckoutTokens, sources: StoreSources = getStoreSources()): Promise<CheckoutResult> {
  return sources.checkout.load(tokens);
}

/** `input` — untrusted form values (e.g. from the request body). */
export async function updateCheckoutDetails(
  tokens: CheckoutTokens,
  input: unknown,
  sources: StoreSources = getStoreSources(),
): Promise<CheckoutResult> {
  if (!isJsonObject(input)) throw new StoreError("invalid_input", "Checkout details must be an object");
  const current = await sources.checkout.load(tokens);
  if (current.checkout.cart.items.length === 0 || !current.checkout.region) {
    throw new StoreError("cart_empty", "Checkout requires a non-empty cart");
  }
  const countries = current.checkout.region.countries.map((country) => country.code);
  const validated = validateCheckoutDetails(readFormValues(input), countries);
  if (!validated.ok) throw new CheckoutValidationError(validated.errors);
  return sources.checkout.updateDetails(tokens, validated.details);
}

export function selectShippingOption(
  tokens: CheckoutTokens,
  optionId: string,
  sources: StoreSources = getStoreSources(),
): Promise<CheckoutResult> {
  if (!isValidId(optionId)) throw new StoreError("invalid_input", "Invalid shipping option id");
  return sources.checkout.selectShippingOption(tokens, optionId);
}

const MAX_ID_LENGTH = 200;

function isValidId(value: string): boolean {
  return value.trim().length > 0 && value.length <= MAX_ID_LENGTH;
}

/** Whether the active mode places orders (Medusa) — in mock, checkout ends at the summary. */
export function checkoutPlacesOrders(sources: StoreSources = getStoreSources()): boolean {
  return sources.checkout.placesOrders;
}

/** `paymentProviderId` — an untrusted identifier from the browser; the adapter checks it against the region's list. */
export function placeOrder(
  tokens: CheckoutTokens,
  paymentProviderId: string,
  sources: StoreSources = getStoreSources(),
): Promise<PlacedOrder> {
  if (!sources.checkout.placesOrders) throw new StoreError("not_configured", "Orders can only be placed in medusa mode");
  if (!isValidId(paymentProviderId)) throw new StoreError("invalid_input", "Invalid payment provider id");
  return sources.checkout.placeOrder(tokens, paymentProviderId);
}

export function getPlacedOrder(orderId: string, sources: StoreSources = getStoreSources()): Promise<CustomerOrder> {
  if (!isValidId(orderId)) throw new StoreError("not_found", "Invalid order id");
  return sources.checkout.getPlacedOrder(orderId);
}

/**
 * Data for the last step before the order — when complete: customer details,
 * the selected shipping available, and a summary. Otherwise a list of what is missing.
 * The function sends nothing — the order is placed separately by `placeOrder` (Medusa only).
 */
export type PreparedCheckout =
  | { status: "ready"; data: CheckoutData }
  | { status: "incomplete"; missing: Array<"cart" | "details" | "shipping"> };

export function prepareCheckout(checkout: Checkout): PreparedCheckout {
  if (checkout.cart.items.length === 0 || !checkout.summary) return { status: "incomplete", missing: ["cart"] };
  const shippingOption =
    checkout.shippingOptions?.find((option) => option.id === checkout.selectedShippingOptionId && option.available) ?? null;
  const missing: Array<"details" | "shipping"> = [];
  if (!checkout.details) missing.push("details");
  if (!shippingOption || !checkout.summary.shipping) missing.push("shipping");
  if (!checkout.details || !shippingOption || missing.length > 0) return { status: "incomplete", missing };
  return {
    status: "ready",
    data: { cartId: checkout.cart.id, details: checkout.details, shippingOption, summary: checkout.summary },
  };
}
