import type { APIRoute } from "astro";
import { siteLocale } from "@/config/site";
import { clearSession, readSessionToken } from "@/lib/account/session";
import { jsonResponse } from "@/lib/cart/server";
import { getStoreSources } from "@/lib/store/factory";
import { readOrders } from "@/lib/webmcp/server/orders";

/** `GET /api/account/orders` — the signed-in customer's orders for WebMCP tools. */
export const prerender = false;

export const GET: APIRoute = async ({ url, cookies }) => {
  const token = readSessionToken(cookies);
  const output = await readOrders({ params: url.searchParams, token, locale: siteLocale, sources: getStoreSources() });
  // An expired session, as on the account pages.
  if (output.status === 401 && token !== null) clearSession(cookies);
  return jsonResponse(output.body, output.status);
};
