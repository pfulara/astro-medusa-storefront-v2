import type { CustomerOrder, OrderReturnSummary } from "../types";

/**
 * Order returns summary (stage 17). The Medusa Store API does not expose
 * returns (there is no returns list endpoint, and the `returns` relation is outside the list of
 * allowed order fields) — the state is derived from line item quantities
 * (`items.detail.return_*_quantity`) and payment status (refund).
 */

/** `null` — the order has no return activity. */
export function summarizeReturns(order: CustomerOrder): OrderReturnSummary | null {
  const lines = order.items
    .filter((item) => item.returns.requested + item.returns.received + item.returns.dismissed > 0)
    .map((item) => ({ item, returns: item.returns }));
  const refund =
    order.paymentStatus === "refunded" ? "refunded" : order.paymentStatus === "partially_refunded" ? "partially_refunded" : "none";
  if (lines.length === 0 && refund === "none") return null;

  const sum = (key: "requested" | "received" | "dismissed") => lines.reduce((total, line) => total + line.returns[key], 0);
  return {
    order: {
      id: order.id,
      displayId: order.displayId,
      createdAt: order.createdAt,
      status: order.status,
      fulfillmentStatus: order.fulfillmentStatus,
      paymentStatus: order.paymentStatus,
      total: order.total,
      itemCount: order.itemCount,
    },
    lines,
    requested: sum("requested"),
    received: sum("received"),
    dismissed: sum("dismissed"),
    refund,
  };
}

/** Orders with return activity, in input order (newest first). */
export function collectReturns(orders: readonly CustomerOrder[]): OrderReturnSummary[] {
  return orders.flatMap((order) => {
    const summary = summarizeReturns(order);
    return summary ? [summary] : [];
  });
}
