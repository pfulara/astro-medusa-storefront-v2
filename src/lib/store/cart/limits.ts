/**
 * Quantity rules shared by both modes. The per-line limit protects the demo from
 * absurd values; in `medusa` mode the backend may additionally reject a
 * quantity (stock) — its response then takes precedence.
 *
 * Dependency-free module (imported by `errors.ts` and service validation).
 */
export const MAX_LINE_QUANTITY = 10;

/** Quantity must be an integer ≥ 1 (the upper limit is checked by `assertQuantityLimit`). */
export function isPositiveQuantity(quantity: unknown): quantity is number {
  return typeof quantity === "number" && Number.isInteger(quantity) && quantity >= 1;
}
