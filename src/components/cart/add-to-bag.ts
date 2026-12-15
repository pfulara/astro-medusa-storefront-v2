import type { CartAction, CartResponse } from "@/lib/cart/protocol";
import { cartRequest } from "./cart-client";
import { CART_ADDED_EVENT, type CartAddedDetail } from "./cart-events";

/** Adds an item and announces it (drawer) — shared by the product page button and the WebMCP tools. */
export async function addToBag(item: Omit<Extract<CartAction, { action: "add" }>, "action">): Promise<CartResponse> {
  const response = await cartRequest({ action: "add", ...item });
  if (response.ok) {
    const detail: CartAddedDetail = { cart: response.cart, lineItemId: response.lineItemId, notices: response.notices };
    document.dispatchEvent(new CustomEvent(CART_ADDED_EVENT, { detail }));
  }
  return response;
}
