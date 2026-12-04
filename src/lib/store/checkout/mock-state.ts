import type { CartNotice, CheckoutDetails } from "../types";
import { isJsonObject } from "../validation";
import { detailsToFormValues, readFormValues, validateCheckoutDetails } from "./details";

/**
 * Checkout state in `mock` mode: contact details, address and the selected shipping.
 *
 * Stored by the browser in **sessionStorage** (cleared when the
 * tab closes — personal data is not kept long-term) and sent with every
 * request to `/api/checkout`. The server stores nothing: it treats the state as
 * untrusted input and validates it again on every read.
 *
 * Versioning as in `cart/mock-state.ts`: another version or corrupted entry
 * → empty state with a notice.
 */

export const MOCK_CHECKOUT_STATE_VERSION = 1;
export const MAX_MOCK_CHECKOUT_TOKEN_LENGTH = 4_000;

export interface MockCheckoutState {
  details: CheckoutDetails | null;
  shippingOptionId: string | null;
}

export interface MockCheckoutStateReadResult {
  state: MockCheckoutState;
  notices: CartNotice[];
}

const RESET_NOTICE: CartNotice = {
  code: "cart_reset",
  message: "We couldn't restore your checkout details. Please enter them again.",
};

export function emptyMockCheckoutState(): MockCheckoutState {
  return { details: null, shippingOptionId: null };
}

/** `countries` — region country codes; data outside the region is rejected like any other invalid data. */
export function readMockCheckoutState(token: string | null, countries: readonly string[]): MockCheckoutStateReadResult {
  if (token === null || token === "") return { state: emptyMockCheckoutState(), notices: [] };
  const reset = (reason: string): MockCheckoutStateReadResult => {
    // No state content in the log — it contains personal data.
    console.warn(`[checkout] mock checkout state discarded: ${reason}`);
    return { state: emptyMockCheckoutState(), notices: [RESET_NOTICE] };
  };
  if (token.length > MAX_MOCK_CHECKOUT_TOKEN_LENGTH) return reset("state is too large");

  let raw: unknown;
  try {
    raw = JSON.parse(token);
  } catch {
    return reset("invalid JSON");
  }
  if (!isJsonObject(raw)) return reset("expected an object");
  if (raw["v"] !== MOCK_CHECKOUT_STATE_VERSION) return reset("unsupported version");

  const rawOption = raw["shippingOptionId"];
  if (rawOption !== null && rawOption !== undefined && (typeof rawOption !== "string" || rawOption.length > 200)) {
    return reset("invalid shipping option");
  }
  const rawDetails = raw["details"];
  let details: CheckoutDetails | null = null;
  if (rawDetails !== null && rawDetails !== undefined) {
    if (!isJsonObject(rawDetails)) return reset("invalid details");
    const validated = validateCheckoutDetails(readFormValues(rawDetails), countries);
    if (!validated.ok) return reset("details failed validation");
    details = validated.details;
  }
  return { state: { details, shippingOptionId: typeof rawOption === "string" ? rawOption : null }, notices: [] };
}

/** Canonical serialization; empty state → `null` (the browser removes the entry). */
export function serializeMockCheckoutState(state: MockCheckoutState): string | null {
  if (state.details === null && state.shippingOptionId === null) return null;
  return JSON.stringify({
    v: MOCK_CHECKOUT_STATE_VERSION,
    // Flat form field serialization — the same format that `readFormValues` validates.
    details: state.details ? detailsToFormValues(state.details) : null,
    shippingOptionId: state.shippingOptionId,
  });
}
