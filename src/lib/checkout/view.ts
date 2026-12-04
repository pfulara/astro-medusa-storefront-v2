import { buildCartView, type CartView, type ImageResolver } from "@/lib/cart/view";
import { detailsToFormValues, type CheckoutFormValues } from "@/lib/store/checkout/details";
import { formatMoney } from "@/lib/store/money";
import { prepareCheckout } from "@/lib/store/services/checkout";
import type { Checkout, CheckoutDetails, Country, Money, PaymentMethodInfo } from "@/lib/store/types";

/**
 * Checkout view sent to the browser: amounts formatted on the server,
 * ready labels. The client computes nothing — it inserts texts and drives the steps.
 */

export interface ShippingOptionView {
  id: string;
  name: string;
  description: string | null;
  /** Formatted price (“Free” for 0); `null` when the option cannot be priced. */
  price: string | null;
  available: boolean;
  selected: boolean;
}

export interface CheckoutSummaryView {
  subtotal: string;
  /** `null` until delivery is selected. */
  shipping: string | null;
  total: string;
}

export interface CheckoutDetailsView {
  email: string;
  /** Address on consecutive lines (full name, street, postal code and city, country, phone). */
  addressLines: string[];
}

export interface CheckoutReviewView {
  details: CheckoutDetailsView;
  shippingName: string;
  shippingPrice: string;
  summary: CheckoutSummaryView;
}

export interface CheckoutView {
  cart: CartView;
  countries: Country[];
  /** Saved data to fill the form; `null` when none has been provided yet. */
  form: CheckoutFormValues | null;
  details: CheckoutDetailsView | null;
  /** `needs_details` — shipping options depend on an address that does not exist yet. */
  shipping: { status: "needs_details" } | { status: "ready"; options: ShippingOptionView[] };
  paymentMethods: PaymentMethodInfo[];
  summary: CheckoutSummaryView | null;
  /** Complete data before placing the order (last demo step); `null` when something is missing. */
  review: CheckoutReviewView | null;
}

function price(money: Money, locale: string): string {
  return money.amount === 0 ? "Free" : formatMoney(money, locale);
}

function detailsView(details: CheckoutDetails, countries: readonly Country[]): CheckoutDetailsView {
  const address = details.shippingAddress;
  const country = countries.find((candidate) => candidate.code === address.countryCode)?.name ?? address.countryCode.toUpperCase();
  const lines = [
    `${address.firstName} ${address.lastName}`,
    address.address1,
    address.address2,
    `${address.postalCode} ${address.city}`,
    country,
    address.phone,
  ];
  return { email: details.email, addressLines: lines.filter((line): line is string => line !== null && line !== "") };
}

export async function buildCheckoutView(checkout: Checkout, locale: string, resolveImage: ImageResolver): Promise<CheckoutView> {
  const countries = checkout.region?.countries ?? [];
  const summary: CheckoutSummaryView | null = checkout.summary
    ? {
        subtotal: formatMoney(checkout.summary.subtotal, locale),
        shipping: checkout.summary.shipping ? price(checkout.summary.shipping, locale) : null,
        total: formatMoney(checkout.summary.total, locale),
      }
    : null;
  const details = checkout.details ? detailsView(checkout.details, countries) : null;
  const prepared = prepareCheckout(checkout);

  return {
    cart: await buildCartView(checkout.cart, locale, resolveImage),
    countries: countries.map((country) => ({ ...country })),
    form: checkout.details ? detailsToFormValues(checkout.details) : null,
    details,
    shipping:
      checkout.shippingOptions === null
        ? { status: "needs_details" }
        : {
            status: "ready",
            options: checkout.shippingOptions.map((option) => ({
              id: option.id,
              name: option.name,
              description: option.description,
              price: option.price ? price(option.price, locale) : null,
              available: option.available,
              selected: option.id === checkout.selectedShippingOptionId,
            })),
          },
    paymentMethods: checkout.paymentMethods.map((method) => ({ ...method })),
    summary,
    review:
      prepared.status === "ready" && details && summary && prepared.data.summary.shipping
        ? {
            details,
            shippingName: prepared.data.shippingOption.name,
            shippingPrice: price(prepared.data.summary.shipping, locale),
            summary,
          }
        : null,
  };
}
