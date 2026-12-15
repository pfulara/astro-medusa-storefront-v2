import type { CartNotice } from "@/lib/store/types";
import type { CartView } from "@/lib/cart/view";

/** The product was added (after the server response) — the drawer shows a confirmation. */
export const CART_ADDED_EVENT = "cart:added";

export interface CartAddedDetail {
  cart: CartView;
  lineItemId: string | null;
  notices: CartNotice[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readCartAdded(event: Event): CartAddedDetail | null {
  if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return null;
  const { cart, lineItemId, notices } = event.detail;
  if (!isRecord(cart) || !Array.isArray(cart["items"]) || !Array.isArray(notices)) return null;
  if (lineItemId !== null && typeof lineItemId !== "string") return null;
  // The event is sent only by cart/add-to-bag.ts from a response checked by cart-client.ts.
  return event.detail as unknown as CartAddedDetail;
}
