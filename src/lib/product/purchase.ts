import { getAvailabilityLabel } from "@/lib/store/product";
import type { Availability } from "@/lib/store/types";
import type { SelectableProduct, SelectableVariant, SelectionResult } from "@/lib/store/variant-selection";

/**
 * Purchase panel data passed to the browser (JSON in the page) and a shared
 * description of the selection state for server and client — the same text regardless of
 * who renders it.
 *
 * Prices reach the client as ready texts formatted on the server
 * (`formatMoney`) — the browser recalculates nothing.
 */

export interface PriceView {
  /** E.g. “From” for a price range; `null` for the price of a specific variant. */
  prefix: string | null;
  amount: string;
  /** Price before the discount; `null` when there is no discount. */
  original: string | null;
}

export interface PurchaseVariant extends SelectableVariant {
  sku: string | null;
  price: PriceView | null;
}

export interface PurchaseData extends SelectableProduct<PurchaseVariant> {
  customVariants: PurchaseVariant[];
  productHref: string;
  /** Price shown before a complete variant is selected (the product price range). */
  fallbackPrice: PriceView | null;
  /** All variants sold out. */
  soldOut: boolean;
}

export type StatusTone = "neutral" | "success" | "warning" | "danger";

export interface PurchaseStatus {
  text: string;
  tone: StatusTone;
}

function availabilityTone(availability: Availability): StatusTone {
  switch (availability) {
    case "in_stock":
      return "success";
    case "low_stock":
      return "warning";
    case "out_of_stock":
      return "danger";
    case "unknown":
      return "neutral";
  }
}

export function describeSelection(result: SelectionResult<SelectableVariant>, soldOut: boolean): PurchaseStatus {
  if (soldOut) return { text: "Sold out", tone: "danger" };
  switch (result.status) {
    case "incomplete":
      return { text: `Select a ${result.missing.title.toLowerCase()} to see availability`, tone: "neutral" };
    case "invalid":
      return { text: "This combination isn't available — choose another option", tone: "danger" };
    case "unavailable":
      return { text: "Out of stock — choose another option", tone: "danger" };
    case "ok":
      return { text: getAvailabilityLabel(result.variant.availability), tone: availabilityTone(result.variant.availability) };
    case "no_variants":
      return { text: "Currently unavailable", tone: "danger" };
  }
}

export const statusToneClasses: Record<StatusTone, string> = {
  neutral: "text-fg-muted",
  success: "text-success",
  warning: "text-accent",
  danger: "text-danger",
};

/** Price to display: of the specific variant when selected, otherwise the product range. */
export function selectPriceView(data: PurchaseData, result: SelectionResult<PurchaseVariant>): PriceView | null {
  if ((result.status === "ok" || result.status === "unavailable") && result.variant.price) return result.variant.price;
  return data.fallbackPrice;
}
