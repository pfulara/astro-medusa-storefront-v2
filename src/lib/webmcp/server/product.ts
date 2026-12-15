import { buildPurchaseData } from "@/lib/product/purchase-data";
import type { StoreSources } from "@/lib/store/contracts";
import { getStoreSources } from "@/lib/store/factory";
import { getProductByHandle } from "@/lib/store/services/catalog";
import { canOpenCustomizer } from "@/lib/store/product";
import { isStoreError } from "@/lib/store/errors";
import { plainText, toolError } from "../result";
import { productPriceText } from "./catalog";
import { readFailure, type ReadOutput } from "./response";

/** Product details for agents (`GET /api/products/[handle]`): options and variants with the ids that the cart accepts. */

const MAX_DESCRIPTION_LENGTH = 500;

function shorten(text: string | null): string | null {
  if (text === null) return null;
  const plain = plainText(text);
  return plain.length > MAX_DESCRIPTION_LENGTH ? `${plain.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…` : plain;
}

export async function readProduct(input: { handle: string; locale: string; sources?: StoreSources }): Promise<ReadOutput> {
  try {
    const product = await getProductByHandle(input.handle, input.sources ?? getStoreSources());
    const data = buildPurchaseData(product, input.locale);
    const titles = new Map(data.options.map((option) => [option.id, option.title]));
    const price = productPriceText(product, input.locale);
    const customPrices = new Set(data.customVariants.flatMap((variant) => (variant.price ? [plainText(variant.price.amount)] : [])));
    const [customPrice] = customPrices;
    return {
      status: 200,
      body: {
        ok: true,
        product_id: product.id,
        handle: product.handle,
        title: product.title,
        brand: product.brand,
        description: shorten(product.description),
        price,
        options: Object.fromEntries(data.options.map((option) => [option.title, option.values])),
        // “Custom” variants are bought only with a design, so they are not offered here.
        variants: data.variants.map((variant) => {
          const amount = variant.price ? plainText(variant.price.amount) : null;
          return {
            variant_id: variant.id,
            ...Object.fromEntries(variant.options.map((option) => [titles.get(option.optionId) ?? option.optionId, option.value])),
            availability: variant.availability,
            ...(amount !== price ? { price: amount } : {}),
            ...(variant.price?.original ? { price_before_discount: plainText(variant.price.original) } : {}),
          };
        }),
        customizable: canOpenCustomizer(product),
        ...(customPrices.size === 1 && customPrice ? { custom_design_price: customPrice } : {}),
      },
    };
  } catch (error) {
    if (isStoreError(error) && error.code === "not_found") {
      return { status: 404, body: toolError("not_found", "No product has this handle. Use search_products to find one.") };
    }
    return readFailure("product", error);
  }
}
