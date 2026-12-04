import { StoreError } from "../errors";
import { isPositiveQuantity, MAX_LINE_QUANTITY } from "./limits";

export function assertValidQuantity(quantity: number): void {
  if (!isPositiveQuantity(quantity)) {
    throw new StoreError("invalid_input", `Quantity must be a positive integer, received ${String(quantity)}`);
  }
  assertQuantityLimit(quantity);
}

export function assertQuantityLimit(quantity: number): void {
  if (quantity > MAX_LINE_QUANTITY) {
    throw new StoreError("quantity_limit", `Quantity must not exceed ${MAX_LINE_QUANTITY}, received ${quantity}`);
  }
}
