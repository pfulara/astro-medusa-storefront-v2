import { StoreError } from "@/lib/store/errors";
import { isJsonObject } from "@/lib/store/validation";
import type { CheckoutRequest } from "./protocol";

/**
 * Validation of the `POST /api/checkout` body at the system boundary (shape and types).
 * The form field rules are checked by the service (`validateCheckoutDetails`).
 */

function fail(message: string): never {
  throw new StoreError("invalid_input", `Invalid checkout request: ${message}`);
}

function readToken(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`"${key}" must be a string`);
  return value;
}

export function parseCheckoutRequest(raw: unknown): CheckoutRequest {
  if (!isJsonObject(raw)) fail("expected an object");
  const tokens = { cartToken: readToken(raw, "cartToken"), checkoutToken: readToken(raw, "checkoutToken") };

  switch (raw["action"]) {
    case "load":
      return { action: "load", ...tokens };
    case "update-details": {
      const details = raw["details"];
      if (!isJsonObject(details)) fail(`"details" must be an object`);
      return { action: "update-details", details, ...tokens };
    }
    case "select-shipping": {
      const optionId = raw["optionId"];
      if (typeof optionId !== "string" || optionId.trim().length === 0 || optionId.length > 200) {
        fail(`"optionId" must be a non-empty string`);
      }
      return { action: "select-shipping", optionId, ...tokens };
    }
    case "place-order": {
      const paymentProviderId = raw["paymentProviderId"];
      if (typeof paymentProviderId !== "string" || paymentProviderId.trim().length === 0 || paymentProviderId.length > 200) {
        fail(`"paymentProviderId" must be a non-empty string`);
      }
      return { action: "place-order", paymentProviderId, ...tokens };
    }
    default:
      return fail("unknown action");
  }
}
