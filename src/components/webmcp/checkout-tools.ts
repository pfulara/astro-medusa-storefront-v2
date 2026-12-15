import type { CheckoutController } from "@/lib/checkout/controller";
import { registerTools } from "@/lib/webmcp/register";
import { createCheckoutTools } from "@/lib/webmcp/tools/checkout";

/** Tools of the checkout page (CheckoutView.astro). */
export async function registerCheckoutTools(checkout: CheckoutController): Promise<void> {
  await registerTools(createCheckoutTools(checkout));
}
