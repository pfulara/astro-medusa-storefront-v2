import type { APIRoute } from "astro";
import { siteLocale } from "@/config/site";
import { CART_COOKIE, PLACED_ORDER_COOKIE, jsonResponse, methodNotAllowed, readJsonBody, resolveCartThumbnail } from "@/lib/cart/server";
import { handleCheckoutRequest } from "@/lib/checkout/handler";
import type { CheckoutErrorResponse } from "@/lib/checkout/protocol";
import { getStoreSources } from "@/lib/store/factory";

/**
 * `POST /api/checkout` — preparing purchase data (both modes): reading
 * the checkout, customer data and address, shipping selection; in `medusa` mode also
 * order placement (stage 18).
 *
 * The Medusa cart is referenced by an httpOnly cookie (managed by `/api/cart`;
 * here deleted only after the order is placed); in `mock` mode the browser sends the state.
 * The endpoint does not log request bodies: they contain personal data.
 */

export const prerender = false;

const MAX_BODY_LENGTH = 80_000;
/** The confirmation page is available for a day after the order is placed. */
const PLACED_ORDER_MAX_AGE = 60 * 60 * 24;

export const POST: APIRoute = async ({ request, cookies, url }) => {
  const read = await readJsonBody(request, MAX_BODY_LENGTH);
  if (!read.ok) {
    const body: CheckoutErrorResponse = { ok: false, error: { code: "invalid_input", message: read.message } };
    return jsonResponse(body, read.status);
  }

  const output = await handleCheckoutRequest({
    body: read.body,
    cartCookie: cookies.get(CART_COOKIE)?.value ?? null,
    sources: getStoreSources(),
    locale: siteLocale,
    resolveImage: resolveCartThumbnail,
  });
  if (output.placedOrderId) {
    // A completed cart accepts no more changes — new purchases start a new cart.
    cookies.delete(CART_COOKIE, { path: "/" });
    cookies.set(PLACED_ORDER_COOKIE, output.placedOrderId, {
      path: "/order",
      httpOnly: true,
      sameSite: "lax",
      secure: url.protocol === "https:",
      maxAge: PLACED_ORDER_MAX_AGE,
    });
  }
  return jsonResponse(output.body, output.status);
};

// Other methods → 405 with an Allow header (instead of Astro's default 404).
export const ALL: APIRoute = () => methodNotAllowed();
