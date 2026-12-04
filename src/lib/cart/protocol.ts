import type { CartNotice } from "@/lib/store/types";
import type { CartView } from "./view";

/**
 * `POST /api/cart` protocol — types shared by client and server.
 *
 * One endpoint with actions (discriminated union). The `token` in the request
 * body is used only when the cart belongs to the browser (`persistence:
 * "client"`, mock mode); in medusa mode the cart ID lives
 * in an httpOnly cookie, and the token from the body is ignored.
 */

export const CART_API_PATH = "/api/cart";
/** localStorage key of the cart state (the format version is in the state itself). */
export const CART_STORAGE_KEY = "forme:cart";
/** DOM event with the current cart view (`detail: CartUpdateDetail`). */
export const CART_UPDATED_EVENT = "cart:updated";

export type CartAction =
  | { action: "retrieve" }
  | { action: "add"; productId: string; variantId: string; quantity: number; design: unknown }
  | { action: "update"; lineItemId: string; quantity: number }
  | { action: "remove"; lineItemId: string }
  | { action: "clear" };

export type CartRequest = CartAction & { token?: string | null };

export interface CartSuccessResponse {
  ok: true;
  cart: CartView;
  /** Token for the browser to remember; `null` with `persistence: "server"` or an empty cart. */
  token: string | null;
  persistence: "client" | "server";
  notices: CartNotice[];
  /** The line item the `add` operation concerned (for confirmation in the drawer). */
  lineItemId: string | null;
}

export interface CartErrorResponse {
  ok: false;
  error: { code: string; message: string };
}

export type CartResponse = CartSuccessResponse | CartErrorResponse;

export interface CartUpdateDetail {
  cart: CartView;
  notices: CartNotice[];
}
