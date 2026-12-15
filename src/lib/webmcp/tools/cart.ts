import type { CartAction, CartErrorResponse, CartResponse } from "@/lib/cart/protocol";
import type { CartView } from "@/lib/cart/view";
import { MAX_LINE_QUANTITY } from "@/lib/store/cart/limits";
import type { CartNotice } from "@/lib/store/types";
import { ToolInput, ToolInputError } from "../input";
import type { WebMcpTool } from "../register";
import { plainText, plainTextOrNull, toolError, type ToolResult } from "../result";
import { awaitingUserError } from "../user-gate";

/** The user's bag — the same client and server rules as the buttons on the page. */

export interface AddToBagInput {
  productId: string;
  variantId: string;
  quantity: number;
  design: unknown;
}

export interface CartToolDeps {
  request(action: CartAction): Promise<CartResponse>;
  /** Adds the item and shows the confirmation drawer. */
  addToBag(input: AddToBagInput): Promise<CartResponse>;
}

/** Cart without images and links — only what is needed for a decision. */
export function cartSummary(cart: CartView): Record<string, unknown> {
  return {
    item_count: cart.itemCount,
    items: cart.items.map((item) => ({
      line_item_id: item.id,
      title: item.productTitle,
      variant: item.variantLabel,
      quantity: item.quantity,
      max_quantity: item.maxQuantity,
      unit_price: plainText(item.unitPrice),
      total: plainText(item.total),
      ...(item.design ? { design_id: item.design.designId } : {}),
    })),
    subtotal: plainTextOrNull(cart.subtotal),
  };
}

export function noticeMessages(notices: readonly CartNotice[]): Record<string, unknown> {
  return notices.length > 0 ? { notices: notices.map((notice) => notice.message) } : {};
}

function cartError(error: CartErrorResponse["error"]): ToolResult {
  // The shopper-facing message for these codes is general; the agent needs to know which argument to fix.
  if (error.code === "invalid_input" || error.code === "not_found") {
    return toolError(error.code, "The store did not recognise this item. Check the ids with get_product or get_cart.");
  }
  return toolError(error.code, error.message);
}

export function cartResult(response: CartResponse): ToolResult {
  if (!response.ok) return cartError(response.error);
  return { ok: true, ...cartSummary(response.cart), ...noticeMessages(response.notices) };
}

export function createCartTools(deps: CartToolDeps): WebMcpTool[] {
  return [
    {
      name: "get_cart",
      description: "Read the user's shopping bag: items with line_item_id, quantities, limits and prices. Delivery cost is added at checkout.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      execute: async (raw) => {
        ToolInput.read(raw, []);
        return cartResult(await deps.request({ action: "retrieve" }));
      },
    },
    {
      name: "add_to_cart",
      description: "Add a product variant to the user's shopping bag and show the bag confirmation. Returns the updated bag. Adding the same variant again increases its quantity.",
      inputSchema: {
        type: "object",
        properties: {
          product_id: { type: "string", description: "product_id from get_product." },
          variant_id: { type: "string", description: "variant_id from get_product." },
          quantity: { type: "integer", minimum: 1, maximum: MAX_LINE_QUANTITY, default: 1 },
        },
        required: ["product_id", "variant_id"],
        additionalProperties: false,
      },
      execute: async (raw) => {
        const blocked = awaitingUserError();
        if (blocked) return blocked;
        const input = ToolInput.read(raw, ["product_id", "variant_id", "quantity"]);
        return cartResult(
          await deps.addToBag({
            productId: input.text("product_id"),
            variantId: input.text("variant_id"),
            quantity: input.integer("quantity", { min: 1, max: MAX_LINE_QUANTITY }) ?? 1,
            design: null,
          }),
        );
      },
    },
    {
      name: "update_cart_item",
      description: "Set the quantity of one item in the user's shopping bag. Quantity 0 removes the item. Returns the updated bag.",
      inputSchema: {
        type: "object",
        properties: {
          line_item_id: { type: "string", description: "line_item_id from get_cart." },
          quantity: { type: "integer", minimum: 0, maximum: MAX_LINE_QUANTITY },
        },
        required: ["line_item_id", "quantity"],
        additionalProperties: false,
      },
      execute: async (raw) => {
        const blocked = awaitingUserError();
        if (blocked) return blocked;
        const input = ToolInput.read(raw, ["line_item_id", "quantity"]);
        const lineItemId = input.text("line_item_id");
        const quantity = input.integer("quantity", { min: 0, max: MAX_LINE_QUANTITY });
        if (quantity === null) throw new ToolInputError(`"quantity" is required.`);
        return cartResult(
          await deps.request(quantity === 0 ? { action: "remove", lineItemId } : { action: "update", lineItemId, quantity }),
        );
      },
    },
  ];
}
