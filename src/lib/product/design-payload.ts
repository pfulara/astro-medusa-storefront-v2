import type { CustomizerSpec } from "@/lib/three/customizer-spec";
import { parseDesign, saveDesign, type SavedSneakerDesign } from "@/lib/three/design-schema";

/**
 * Customizer payload for a cart line item (stage 10 will perform the operation itself).
 *
 * Contains only identifiers and appearance data — no prices or totals:
 * the line item price is determined by the variant (in medusa mode — the backend), and the design does not
 * change it. The design is re-validated against the product
 * specification, so a color outside the zone lists or a design of
 * another product cannot reach the cart.
 */
export interface DesignLineItemPayload {
  productId: string;
  variantId: string;
  designId: string;
  design: SavedSneakerDesign;
}

export interface DesignPayloadInput {
  /** Selected variant (e.g. size + color); `null` when the selection is incomplete. */
  variantId: string | null;
  /** Product variants — the variant must belong to the product. */
  variantIds: readonly string[];
  /** Design from an untrusted source (client state, localStorage). */
  design: unknown;
  spec: CustomizerSpec;
}

export type DesignPayloadResult = { ok: true; payload: DesignLineItemPayload } | { ok: false; error: string };

export function buildDesignLineItemPayload(input: DesignPayloadInput): DesignPayloadResult {
  if (input.variantId === null) return { ok: false, error: "select a variant first" };
  if (!input.variantIds.includes(input.variantId)) return { ok: false, error: "variant does not belong to this product" };
  const parsed = parseDesign(input.design, input.spec);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const design = saveDesign(parsed.design);
  return {
    ok: true,
    payload: { productId: input.spec.productId, variantId: input.variantId, designId: design.designId, design },
  };
}
