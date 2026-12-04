import type { CartResult, StoreSources } from "../contracts";
import { resolveModelConfig } from "@/lib/three/model-config";
import { validateLineItemDesign } from "../cart/design-validation";
import { assertValidQuantity } from "../cart/quantity";
import { StoreError } from "../errors";
import { getStoreSources } from "../factory";
import type { AddLineItemInput, RemoveLineItemInput, UpdateLineItemInput } from "../types";

/**
 * Cart services — shared by both modes. Input validation (quantity,
 * variant belonging to the product, availability, design) happens here,
 * before the adapter, so both implementations get the same, verified data.
 * Prices and totals are computed by the adapter (in `medusa` mode — the backend).
 *
 * `token` is the opaque cart identifier from `CartResult.token`.
 */

function assertLineItemId(id: string): void {
  if (id.trim().length === 0 || id.length > 512) throw new StoreError("invalid_input", "Invalid line item id");
}

export function getCartPersistence(sources: StoreSources = getStoreSources()): "client" | "server" {
  return sources.cart.persistence;
}

export function getCart(token: string | null, sources: StoreSources = getStoreSources()): Promise<CartResult> {
  return sources.cart.retrieve(token);
}

export interface AddToCartResult extends CartResult {
  /** The line item the product went into (new or increased); `null` when the source did not return it. */
  lineItemId: string | null;
}

export async function addToCart(
  token: string | null,
  input: AddLineItemInput,
  sources: StoreSources = getStoreSources(),
): Promise<AddToCartResult> {
  assertValidQuantity(input.quantity);
  const [product] = (await sources.catalog.listProducts({ ids: [input.productId] })).products;
  if (!product) throw new StoreError("not_found", `Product "${input.productId}" not found`);
  const regular = product.variants.find((candidate) => candidate.id === input.variantId);
  const custom = product.customVariants.find((candidate) => candidate.id === input.variantId);
  const variant = regular ?? custom;
  if (!variant) {
    throw new StoreError("invalid_input", `Variant "${input.variantId}" does not belong to product "${product.id}"`);
  }
  const hasDesign = input.design !== null && input.design !== undefined;
  // Stage 19: the Custom variant is sold only with a design, and a design only on the Custom variant (when the product has one).
  if (custom && !hasDesign) throw new StoreError("invalid_input", `Variant "${variant.id}" requires a custom design`);
  if (hasDesign && regular && product.customVariants.length > 0) {
    throw new StoreError("invalid_input", `A custom design must use a Custom variant of product "${product.id}"`);
  }
  if (variant.price === null) throw new StoreError("not_found", `Variant "${variant.id}" has no price`);
  if (variant.availability === "out_of_stock") {
    throw new StoreError("insufficient_inventory", `Variant "${variant.id}" is out of stock`);
  }
  const design =
    input.design === null || input.design === undefined
      ? null
      : validateLineItemDesign(product, (await resolveModelConfig(product)).model, variant.id, input.design);
  const result = await sources.cart.addLineItem(token, { variantId: variant.id, quantity: input.quantity, design });
  const designId = design?.designId ?? null;
  const line = result.cart.items.find(
    (item) => item.variantId === variant.id && (item.design?.designId ?? null) === designId,
  );
  return { ...result, lineItemId: line?.id ?? null };
}

export async function updateCartItem(
  token: string | null,
  input: UpdateLineItemInput,
  sources: StoreSources = getStoreSources(),
): Promise<CartResult> {
  assertLineItemId(input.lineItemId);
  assertValidQuantity(input.quantity);
  return sources.cart.updateLineItem(token, input);
}

export async function removeCartItem(
  token: string | null,
  input: RemoveLineItemInput,
  sources: StoreSources = getStoreSources(),
): Promise<CartResult> {
  assertLineItemId(input.lineItemId);
  return sources.cart.removeLineItem(token, input);
}

export function clearCart(token: string | null, sources: StoreSources = getStoreSources()): Promise<CartResult> {
  return sources.cart.clear(token);
}
