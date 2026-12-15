import type { APIRoute } from "astro";
import { siteLocale } from "@/config/site";
import { jsonResponse } from "@/lib/cart/server";
import { readProduct } from "@/lib/webmcp/server/product";

/** `GET /api/products/[handle]` — product details for WebMCP tools. */
export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const output = await readProduct({ handle: params["handle"] ?? "", locale: siteLocale });
  return jsonResponse(output.body, output.status);
};
