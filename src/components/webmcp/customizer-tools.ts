import { addToBag } from "@/components/cart/add-to-bag";
import { readPurchaseData } from "@/components/product/variant-selector";
import type { CustomizerController } from "@/lib/product/customizer-controller";
import { registerTools } from "@/lib/webmcp/register";
import { createCustomizerTools } from "@/lib/webmcp/tools/customizer";

/** Tools of a product page with the customizer (SneakerCustomizer.astro). */
export async function registerCustomizerTools(customizer: CustomizerController): Promise<void> {
  const { productId } = customizer.state();
  const panel = document.querySelector<HTMLElement>(`[data-purchase][data-product-id="${CSS.escape(productId)}"]`);
  const purchase = panel ? readPurchaseData(panel) : null;
  if (purchase) await registerTools(createCustomizerTools({ customizer, purchase, addToBag }));
}
