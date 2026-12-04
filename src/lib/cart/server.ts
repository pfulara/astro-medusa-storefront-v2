import { getImage } from "astro:assets";
import { imageSourceOptions } from "@/lib/images";
import type { ProductImage } from "@/lib/store/types";
import type { CartImageView } from "./view";

/**
 * Elements shared by the `/api/cart` and `/api/checkout` endpoints (server only).
 */

/** httpOnly cookie with the cart ID (`persistence: "server"` cart, medusa mode). */
export const CART_COOKIE = "forme_cart";
/**
 * Most recently placed order (stage 18). The Store API exposes an order by ID
 * without login — the confirmation page shows it only to the browser that
 * placed it (httpOnly cookie), not to anyone who knows the URL.
 */
export const PLACED_ORDER_COOKIE = "forme_order";

const THUMBNAIL_WIDTH = 160;

/** Line item thumbnail via astro:assets (webp, 1x/2x); error → no image (placeholder in the UI). */
export async function resolveCartThumbnail(image: ProductImage): Promise<CartImageView | null> {
  try {
    const result = await getImage({
      ...imageSourceOptions(image.url, image),
      width: THUMBNAIL_WIDTH,
      densities: [1, 2],
      format: "webp",
    });
    return { src: result.src, srcset: result.srcSet.attribute || null, alt: image.alt };
  } catch (error) {
    console.error(`[cart] thumbnail "${image.id}" could not be prepared: ${error instanceof Error ? error.message : "unknown error"}`);
    return null;
  }
}

/** JSON response without cache (cart / customer data). */
export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Response for methods other than POST (`/api/cart` and `/api/checkout` endpoints). */
export function methodNotAllowed(): Response {
  const response = jsonResponse({ ok: false, error: { code: "invalid_input", message: "Method not allowed. Use POST." } }, 405);
  response.headers.set("allow", "POST");
  return response;
}

export type JsonBodyResult = { ok: true; body: unknown } | { ok: false; status: number; message: string };

/**
 * Reading the JSON body with type and size checks. Requires `Content-Type:
 * application/json` — a request from a foreign origin then requires a CORS preflight,
 * which the endpoints do not handle (CSRF protection, alongside `SameSite=Lax`).
 */
export async function readJsonBody(request: Request, maxLength: number): Promise<JsonBodyResult> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415, message: "Expected a JSON request." };
  }
  const text = await request.text();
  if (text.length > maxLength) return { ok: false, status: 413, message: "The request is too large." };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, message: "The request is not valid JSON." };
  }
}
