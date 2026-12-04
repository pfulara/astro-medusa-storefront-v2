import type { CartResult, StoreSources } from "@/lib/store/contracts";
import { getStoreErrorMessage, httpStatusForStoreError, toStoreError } from "@/lib/store/errors";
import { addToCart, type AddToCartResult, clearCart, getCart, removeCartItem, updateCartItem } from "@/lib/store/services/cart";
import type { CartRequest, CartResponse } from "./protocol";
import { parseCartRequest } from "./request";
import { buildCartView, type ImageResolver } from "./view";

/**
 * `POST /api/cart` handling independent of Astro (testable without a server).
 * The endpoint supplies the body and the cookie token, and stores the resulting cookie.
 */

export interface CartHandlerInput {
  body: unknown;
  /** Cart ID from the httpOnly cookie (`persistence: "server"` mode). */
  cookieToken: string | null;
  sources: StoreSources;
  locale: string;
  resolveImage: ImageResolver;
}

export interface CartHandlerOutput {
  status: number;
  body: CartResponse;
  /** `undefined` — no change; `null` — delete the cookie; string — save. */
  cookie: string | null | undefined;
}

function run(
  request: CartRequest,
  token: string | null,
  sources: StoreSources,
): Promise<CartResult | AddToCartResult> {
  switch (request.action) {
    case "retrieve":
      return getCart(token, sources);
    case "add":
      return addToCart(
        token,
        { productId: request.productId, variantId: request.variantId, quantity: request.quantity, design: request.design },
        sources,
      );
    case "update":
      return updateCartItem(token, { lineItemId: request.lineItemId, quantity: request.quantity }, sources);
    case "remove":
      return removeCartItem(token, { lineItemId: request.lineItemId }, sources);
    case "clear":
      return clearCart(token, sources);
  }
}

export async function handleCartRequest(input: CartHandlerInput): Promise<CartHandlerOutput> {
  const persistence = input.sources.cart.persistence;
  try {
    const request = parseCartRequest(input.body);
    // Carts of the two modes do not mix: each reads the token only from its own store.
    const token = persistence === "server" ? input.cookieToken : (request.token ?? null);
    const result = await run(request, token, input.sources);

    const lineItemId = "lineItemId" in result ? result.lineItemId : null;

    return {
      status: 200,
      body: {
        ok: true,
        cart: await buildCartView(result.cart, input.locale, input.resolveImage),
        token: persistence === "client" ? result.token : null,
        persistence,
        notices: result.notices,
        lineItemId,
      },
      cookie: persistence === "server" ? result.token : undefined,
    };
  } catch (error) {
    const storeError = toStoreError(error);
    console.error(`[cart] request failed (${storeError.code}): ${storeError.message}`);
    return {
      status: httpStatusForStoreError(storeError.code),
      body: { ok: false, error: { code: storeError.code, message: getStoreErrorMessage(storeError.code) } },
      cookie: undefined,
    };
  }
}
