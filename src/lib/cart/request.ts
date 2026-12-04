import { StoreError } from "@/lib/store/errors";
import { isJsonObject } from "@/lib/store/validation";
import type { CartRequest } from "./protocol";

/**
 * Validation of the `POST /api/cart` body at the system boundary. Unknown action,
 * missing fields or wrong types → `invalid_input`. Detailed rules (quantity
 * range, variant within the product, design) are checked by the cart services.
 */

function fail(message: string): never {
  throw new StoreError("invalid_input", `Invalid cart request: ${message}`);
}

function readId(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 512) fail(`"${key}" must be a non-empty string`);
  return value;
}

function readQuantity(source: Record<string, unknown>): number {
  const value = source["quantity"];
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`"quantity" must be a number`);
  return value;
}

export function parseCartRequest(raw: unknown): CartRequest {
  if (!isJsonObject(raw)) fail("expected an object");
  const tokenValue = raw["token"];
  if (tokenValue !== undefined && tokenValue !== null && typeof tokenValue !== "string") fail(`"token" must be a string`);
  const token = typeof tokenValue === "string" ? tokenValue : null;

  switch (raw["action"]) {
    case "retrieve":
      return { action: "retrieve", token };
    case "clear":
      return { action: "clear", token };
    case "add":
      return {
        action: "add",
        token,
        productId: readId(raw, "productId"),
        variantId: readId(raw, "variantId"),
        quantity: readQuantity(raw),
        design: raw["design"] ?? null,
      };
    case "update":
      return { action: "update", token, lineItemId: readId(raw, "lineItemId"), quantity: readQuantity(raw) };
    case "remove":
      return { action: "remove", token, lineItemId: readId(raw, "lineItemId") };
    default:
      return fail("unknown action");
  }
}
