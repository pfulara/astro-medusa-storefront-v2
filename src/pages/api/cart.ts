import type { APIRoute } from "astro";
import { siteLocale } from "@/config/site";
import { handleCartRequest } from "@/lib/cart/handler";
import type { CartErrorResponse } from "@/lib/cart/protocol";
import { CART_COOKIE, jsonResponse, methodNotAllowed, readJsonBody, resolveCartThumbnail } from "@/lib/cart/server";
import { readSessionToken } from "@/lib/account/session";
import { getStoreSources } from "@/lib/store/factory";
import { attachCartToCustomer } from "@/lib/store/services/customer";

/**
 * `POST /api/cart` — the browser's only entry point to the cart (both modes).
 *
 * - `Content-Type: application/json` required (CSRF protection, see `readJsonBody`).
 * - In `medusa` mode the cart ID is in an httpOnly cookie; in `mock`
 *   mode the browser sends the state (localStorage) in the `token` field.
 * - The endpoint does not log request bodies or tokens.
 */

export const prerender = false;

const CART_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
const MAX_BODY_LENGTH = 80_000;

export const POST: APIRoute = async ({ request, cookies, url }) => {
  const read = await readJsonBody(request, MAX_BODY_LENGTH);
  if (!read.ok) {
    const body: CartErrorResponse = { ok: false, error: { code: "invalid_input", message: read.message } };
    return jsonResponse(body, read.status);
  }

  const sources = getStoreSources();
  const previousCart = cookies.get(CART_COOKIE)?.value ?? null;
  const output = await handleCartRequest({
    body: read.body,
    cookieToken: previousCart,
    sources,
    locale: siteLocale,
    resolveImage: resolveCartThumbnail,
  });

  // Stage 17: a logged-in customer's new cart immediately belongs to their account
  // (a cart from before login is assigned by the login page).
  const customerToken = sources.customer.available ? readSessionToken(cookies) : null;
  if (customerToken && typeof output.cookie === "string" && output.cookie !== previousCart) {
    await attachCartToCustomer(customerToken, output.cookie, sources);
  }

  if (output.cookie === null) {
    cookies.delete(CART_COOKIE, { path: "/" });
  } else if (output.cookie !== undefined) {
    cookies.set(CART_COOKIE, output.cookie, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: url.protocol === "https:",
      maxAge: CART_COOKIE_MAX_AGE,
    });
  }
  return jsonResponse(output.body, output.status);
};

// Other methods → 405 with an Allow header (instead of Astro's default 404).
export const ALL: APIRoute = () => methodNotAllowed();
