import type {
  Country,
  CustomerOrderSummary,
  OrderFulfillmentStatus,
  OrderPaymentStatus,
  OrderReturnSummary,
  OrderStatus,
  ShippingAddress,
} from "@/lib/store/types";

/**
 * Labels and formatting of account views (stage 17) — one place, without
 * components. Amounts are formatted by `money.ts`.
 */

export type StatusTone = "neutral" | "success" | "danger" | "outline";

export interface StatusView {
  label: string;
  tone: StatusTone;
}

/**
 * A single order status for the customer: cancellation and refund take
 * precedence, then delivery progress.
 */
export function orderStatusView(order: Pick<CustomerOrderSummary, "status" | "fulfillmentStatus" | "paymentStatus">): StatusView {
  if (order.status === "canceled") return { label: "Canceled", tone: "danger" };
  if (order.paymentStatus === "refunded") return { label: "Refunded", tone: "outline" };
  if (order.status === "requires_action") return { label: "Action needed", tone: "danger" };
  return fulfillmentView(order.fulfillmentStatus, order.status);
}

function fulfillmentView(status: OrderFulfillmentStatus, orderStatus: OrderStatus): StatusView {
  switch (status) {
    case "delivered":
      return { label: "Delivered", tone: "success" };
    case "partially_delivered":
      return { label: "Partially delivered", tone: "neutral" };
    case "shipped":
      return { label: "Shipped", tone: "neutral" };
    case "partially_shipped":
      return { label: "Partially shipped", tone: "neutral" };
    case "fulfilled":
      return { label: "Ready to ship", tone: "neutral" };
    case "partially_fulfilled":
      return { label: "Being prepared", tone: "neutral" };
    case "canceled":
      return { label: "Canceled", tone: "danger" };
    case "not_fulfilled":
    case "unknown":
      return orderStatus === "completed" ? { label: "Completed", tone: "success" } : { label: "Processing", tone: "neutral" };
  }
}

export function paymentStatusLabel(status: OrderPaymentStatus): string {
  switch (status) {
    case "not_paid":
      return "Not paid";
    case "awaiting":
      return "Awaiting payment";
    case "authorized":
    case "partially_authorized":
      return "Payment authorized";
    case "captured":
      return "Paid";
    case "partially_captured":
      return "Partially paid";
    case "partially_refunded":
      return "Partially refunded";
    case "refunded":
      return "Refunded";
    case "canceled":
      return "Payment canceled";
    case "requires_action":
      return "Payment needs attention";
    case "unknown":
      return "Unknown";
  }
}

export function refundLabel(refund: OrderReturnSummary["refund"]): string | null {
  if (refund === "refunded") return "Refunded";
  if (refund === "partially_refunded") return "Partially refunded";
  return null;
}

/** Description of a line item's return state, e.g. “2 requested · 1 received”. */
export function returnQuantitiesLabel(returns: { requested: number; received: number; dismissed: number }): string {
  const parts = [
    returns.requested > 0 ? `${returns.requested} requested` : null,
    returns.received > 0 ? `${returns.received} received` : null,
    returns.dismissed > 0 ? `${returns.dismissed} not accepted` : null,
  ];
  return parts.filter((part): part is string => part !== null).join(" · ");
}

export function formatOrderDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", day: "numeric" }).format(new Date(iso));
}

export function itemCountLabel(count: number): string {
  return count === 1 ? "1 item" : `${count} items`;
}

/** Address on consecutive lines (as in the Checkout summary). */
export function addressLines(address: ShippingAddress, countries: readonly Country[] = []): string[] {
  const country = countries.find((candidate) => candidate.code === address.countryCode)?.name ?? address.countryCode.toUpperCase();
  return [
    `${address.firstName} ${address.lastName}`,
    address.address1,
    address.address2,
    `${address.postalCode} ${address.city}`,
    country,
    address.phone,
  ].filter((line): line is string => line !== null && line !== "");
}

/** Number of list pages (at least 1). */
export function pageCount(count: number, pageSize: number): number {
  return Math.max(1, Math.ceil(count / pageSize));
}
