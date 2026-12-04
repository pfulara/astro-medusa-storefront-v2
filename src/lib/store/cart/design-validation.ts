import { buildDesignLineItemPayload } from "@/lib/product/design-payload";
import { buildCustomizerConfig, specFromConfig } from "@/lib/product/customizer";
import type { SavedSneakerDesign } from "@/lib/three/design-schema";
import type { SneakerModelConfig } from "@/lib/three/model-types";
import { StoreError } from "../errors";
import type { Product } from "../types";

/**
 * Validation of a design from the browser before adding it to the cart — the same
 * specification (model from the manifest + `metadata.customizer`) and the same rules as
 * in the customizer. A color outside the zone lists, a design of another
 * product, or a design of a product without a customizer cannot reach the cart.
 *
 * `model` is resolved by the caller (`resolveModelConfig`) — the same model as on
 * the product page, remote as well.
 */
export function validateLineItemDesign(
  product: Product,
  model: SneakerModelConfig | null,
  variantId: string,
  design: unknown,
): SavedSneakerDesign {
  const { config } = buildCustomizerConfig(product, model, {});
  const spec = config ? specFromConfig(config) : null;
  if (!spec?.ok) throw new StoreError("invalid_input", `Product "${product.id}" cannot be customized`);
  const payload = buildDesignLineItemPayload({
    variantId,
    variantIds: [...product.variants, ...product.customVariants].map((variant) => variant.id),
    design,
    spec: spec.spec,
  });
  if (!payload.ok) throw new StoreError("invalid_input", `Invalid design: ${payload.error}`);
  return payload.payload.design;
}
