import type { APIRoute } from "astro";
import { clearSession } from "@/lib/account/session";
import { CART_COOKIE } from "@/lib/cart/server";

/**
 * `POST /account/logout` (stage 17). The session is a JWT in a cookie — logging out
 * removes the cookie. We also remove the cart cookie: the cart is tied to the
 * account and may contain customer data (Checkout address), so it does not stay on a
 * shared device. CSRF: `security.checkOrigin` (POST from a foreign origin → 403).
 */

export const prerender = false;

export const POST: APIRoute = ({ cookies, redirect }) => {
  clearSession(cookies);
  cookies.delete(CART_COOKIE, { path: "/" });
  return redirect("/", 303);
};

// GET does not change state — it redirects to the account.
export const GET: APIRoute = ({ redirect }) => redirect("/account", 303);
