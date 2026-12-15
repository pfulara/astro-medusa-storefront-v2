import { orderStatusView, pageCount, paymentStatusLabel, returnQuantitiesLabel } from "@/lib/account/view";
import type { StoreSources } from "@/lib/store/contracts";
import { isStoreError } from "@/lib/store/errors";
import { formatMoney } from "@/lib/store/money";
import { getOrder, listOrders, ORDERS_PAGE_SIZE, parsePage } from "@/lib/store/services/customer";
import type { CustomerOrderSummary, Money } from "@/lib/store/types";
import { plainText, toolError } from "../result";
import { readFailure, type ReadOutput } from "./response";

/**
 * Customer's orders for agents (`GET /api/account/orders`): a list (`?page=`) or one
 * order (`?id=`). Email, address and phone are deliberately left out.
 */

export interface OrdersReadInput {
  params: URLSearchParams;
  /** Session token from the httpOnly cookie; `null` — not signed in. */
  token: string | null;
  locale: string;
  sources: StoreSources;
}

const SIGN_IN = toolError("unauthorized", "The user is not signed in. Open page sign_in and let them sign in on their own.");

export async function readOrders(input: OrdersReadInput): Promise<ReadOutput> {
  const { token, locale, sources } = input;
  if (!sources.customer.available || token === null) return { status: 401, body: SIGN_IN };
  const money = (value: Money) => plainText(formatMoney(value, locale));
  const summary = (order: CustomerOrderSummary) => ({
    order_id: order.id,
    number: order.displayId,
    date: order.createdAt.slice(0, 10),
    status: orderStatusView(order).label,
    payment: paymentStatusLabel(order.paymentStatus),
    total: money(order.total),
    item_count: order.itemCount,
  });

  try {
    const id = input.params.get("id");
    if (id !== null) {
      const order = await getOrder(token, id, sources);
      return {
        status: 200,
        body: {
          ok: true,
          ...summary(order),
          items: order.items.map((item) => {
            const returns = returnQuantitiesLabel(item.returns);
            return {
              title: item.productTitle,
              variant: item.variantTitle,
              handle: item.productHandle,
              quantity: item.quantity,
              total: money(item.total),
              ...(item.design ? { design_id: item.design.designId } : {}),
              ...(returns ? { returns } : {}),
            };
          }),
          shipping_methods: order.shippingMethods,
          subtotal: money(order.subtotal),
          delivery_cost: money(order.shippingTotal),
          discount: money(order.discountTotal),
        },
      };
    }
    const page = parsePage(input.params.get("page"));
    const list = await listOrders(token, page, sources);
    return {
      status: 200,
      body: { ok: true, count: list.count, page, total_pages: pageCount(list.count, ORDERS_PAGE_SIZE), orders: list.orders.map(summary) },
    };
  } catch (error) {
    if (isStoreError(error) && error.code === "unauthorized") return { status: 401, body: SIGN_IN };
    if (isStoreError(error) && error.code === "not_found") {
      return { status: 404, body: toolError("not_found", "The user has no order with this id. Use order_id from get_orders.") };
    }
    return readFailure("orders", error);
  }
}
