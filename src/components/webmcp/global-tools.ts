import { addToBag } from "@/components/cart/add-to-bag";
import { cartRequest } from "@/components/cart/cart-client";
import { fetchToolResult } from "@/lib/webmcp/fetch-json";
import { registerTools } from "@/lib/webmcp/register";
import { createAccountTools } from "@/lib/webmcp/tools/account";
import { createCartTools } from "@/lib/webmcp/tools/cart";
import { createCatalogTools } from "@/lib/webmcp/tools/catalog";

/** Time for the browser to hand the tool result over before the page unloads. */
const NAVIGATION_DELAY_MS = 50;

/** Tools available on every page. Loaded only in browsers with WebMCP (BaseLayout.astro). */
export async function registerGlobalTools(): Promise<void> {
  // The session is in an httpOnly cookie — the server marks a signed-in customer in the header.
  const signedIn = document.querySelector<HTMLElement>("[data-account-icon]")?.dataset["signedIn"] === "true";
  await registerTools([
    ...createCatalogTools({
      read: fetchToolResult,
      navigate: (path) => window.setTimeout(() => window.location.assign(path), NAVIGATION_DELAY_MS),
    }),
    ...createCartTools({ request: cartRequest, addToBag }),
    ...(signedIn ? createAccountTools(fetchToolResult) : []),
  ]);
}
