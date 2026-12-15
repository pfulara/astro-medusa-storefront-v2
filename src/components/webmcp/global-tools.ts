import { addToBag } from "@/components/cart/add-to-bag";
import { cartRequest } from "@/components/cart/cart-client";
import { fetchToolResult } from "@/lib/webmcp/fetch-json";
import { registerTools } from "@/lib/webmcp/register";
import { createCartTools } from "@/lib/webmcp/tools/cart";
import { createCatalogTools } from "@/lib/webmcp/tools/catalog";

/** Time for the browser to hand the tool result over before the page unloads. */
const NAVIGATION_DELAY_MS = 50;

/** Tools available on every page. Loaded only in browsers with WebMCP (BaseLayout.astro). */
export async function registerGlobalTools(): Promise<void> {
  await registerTools([
    ...createCatalogTools({
      read: fetchToolResult,
      navigate: (path) => window.setTimeout(() => window.location.assign(path), NAVIGATION_DELAY_MS),
    }),
    ...createCartTools({ request: cartRequest, addToBag }),
  ]);
}
