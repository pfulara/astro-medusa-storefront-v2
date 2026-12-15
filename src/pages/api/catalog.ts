import type { APIRoute } from "astro";
import { siteLocale } from "@/config/site";
import { jsonResponse } from "@/lib/cart/server";
import { readCatalog } from "@/lib/webmcp/server/catalog";

/** `GET /api/catalog` — catalog search for WebMCP tools; parameters as on `/explore` plus `collection`. */
export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const output = await readCatalog({ url, locale: siteLocale });
  return jsonResponse(output.body, output.status);
};
