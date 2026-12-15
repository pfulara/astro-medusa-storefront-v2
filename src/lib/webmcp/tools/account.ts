import type { ReadStore } from "../fetch-json";
import { ToolInput, ToolInputError } from "../input";
import type { WebMcpTool } from "../register";

/** Order history of the signed-in customer — read-only, without contact details and addresses. */

const MAX_PAGE = 1000;

export function createAccountTools(read: ReadStore): WebMcpTool[] {
  return [
    {
      name: "get_orders",
      description:
        "Read the signed-in user's orders, newest first: number, date, status and total. Pass order_id to get the items and costs of one order.",
      inputSchema: {
        type: "object",
        properties: {
          order_id: { type: "string", description: "order_id from the list." },
          page: { type: "integer", minimum: 1, description: "Page of the list." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      execute: async (raw, signal) => {
        const input = ToolInput.read(raw, ["order_id", "page"]);
        const orderId = input.optionalText("order_id");
        const page = input.integer("page", { min: 1, max: MAX_PAGE });
        if (orderId && page !== null) throw new ToolInputError(`Use either "order_id" or "page".`);
        const params = new URLSearchParams(orderId ? { id: orderId } : { page: String(page ?? 1) });
        return read(`/api/account/orders?${params.toString()}`, signal);
      },
    },
  ];
}
