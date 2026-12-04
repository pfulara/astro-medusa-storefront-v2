import { MAX_LINE_QUANTITY } from "./cart/limits";

/**
 * Domain errors of the data layer. Each source (mock, Medusa, merchandising)
 * throws errors as `StoreError` with one of the codes below, so the
 * UI can show the right state without knowing the source.
 *
 * `message` is technical (for server logs) and must not contain tokens
 * or customer data. The UI does not display it directly — see `getStoreErrorMessage`.
 */

export type StoreErrorCode =
  /** The record does not exist (e.g. a product with the given handle). */
  | "not_found"
  /** Invalid call input (e.g. a negative limit). */
  | "invalid_input"
  /** Source data does not satisfy the contract (validation at the adapter boundary). */
  | "invalid_data"
  /** The source is not configured for the active mode. */
  | "not_configured"
  /** The operation is not yet implemented for the active mode. */
  | "not_implemented"
  /** The requested quantity exceeds stock or the variant is sold out. */
  | "insufficient_inventory"
  /** The quantity exceeds the per-line item limit (store rule). */
  | "quantity_limit"
  /** The backend rejected the cart operation (e.g. out of stock, stale variant) — details only in the log. */
  | "cart_rejected"
  /** The checkout operation requires a non-empty cart. */
  | "cart_empty"
  /** An earlier checkout step is missing (e.g. the address before choosing shipping). */
  | "checkout_incomplete"
  /** The selected shipping option does not exist or is unavailable for the cart / address. */
  | "shipping_unavailable"
  /** The backend rejected order placement (e.g. payment, stock) — the cart stays unchanged. */
  | "order_rejected"
  /** No customer session, invalid credentials or an expired token (stage 17). */
  | "unauthorized"
  /** An account with this email address already exists (registration). */
  | "account_exists"
  /** Backend unreachable (network, timeout). */
  | "backend_unavailable"
  /** The backend responded with an error. */
  | "backend_error"
  /** Unexpected exception. */
  | "unexpected";

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StoreError";
    this.code = code;
  }
}

export function isStoreError(error: unknown): error is StoreError {
  return error instanceof StoreError;
}

/** Normalizes any exception to a `StoreError`, keeping the original as `cause`. */
export function toStoreError(error: unknown): StoreError {
  if (isStoreError(error)) return error;
  const message = error instanceof Error ? error.message : "Unknown error";
  return new StoreError("unexpected", message, { cause: error });
}

/** HTTP status of an on-demand rendered page response for the given error code. */
export function httpStatusForStoreError(code: StoreErrorCode): number {
  switch (code) {
    case "not_found":
      return 404;
    case "unauthorized":
      return 401;
    case "account_exists":
      return 409;
    case "invalid_input":
      return 400;
    case "insufficient_inventory":
      return 409;
    case "quantity_limit":
      return 400;
    case "cart_rejected":
    case "order_rejected":
      return 422;
    case "cart_empty":
    case "checkout_incomplete":
    case "shipping_unavailable":
      return 409;
    case "not_configured":
    case "not_implemented":
    case "backend_unavailable":
      return 503;
    case "backend_error":
      return 502;
    case "invalid_data":
    case "unexpected":
      return 500;
  }
}

/** A safe, customer-friendly message for the given error code. */
export function getStoreErrorMessage(code: StoreErrorCode): string {
  switch (code) {
    case "not_found":
      return "The content you are looking for is no longer available.";
    case "not_configured":
      return "This content source is not configured for the current store mode.";
    case "not_implemented":
      return "The store backend integration is not available yet.";
    case "backend_unavailable":
      return "The store backend is not responding. Please try again in a moment.";
    case "backend_error":
      return "The store backend returned an error. Please try again later.";
    case "invalid_data":
      return "The store returned data we could not read.";
    case "insufficient_inventory":
      return "There isn't enough stock for the quantity you chose.";
    case "quantity_limit":
      return `You can have up to ${MAX_LINE_QUANTITY} of one item in your bag.`;
    case "cart_rejected":
      return "The store couldn't update your bag. The item may be out of stock or no longer available.";
    case "order_rejected":
      return "We couldn't place your order. Your bag is unchanged — please check your details and try again.";
    case "cart_empty":
      return "Your bag is empty. Add something to it before checking out.";
    case "checkout_incomplete":
      return "Add your contact details and delivery address first.";
    case "shipping_unavailable":
      return "That delivery option isn't available for your address. Please choose another one.";
    case "unauthorized":
      return "Please sign in to continue.";
    case "account_exists":
      return "An account with this email already exists. Sign in instead.";
    case "invalid_input":
    case "unexpected":
      return "Something went wrong while loading this content.";
  }
}
