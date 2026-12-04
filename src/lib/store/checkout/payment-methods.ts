import type { PaymentMethodInfo } from "../types";

/**
 * Mapping of payment provider identifiers (Medusa v2 format:
 * `pp_{identifier}_{id}`) to a safe UI model. The Store API returns only
 * identifiers, so labels live on the storefront side.
 *
 * Presentation only: the storefront does not create a payment collection or
 * payment session and does not hand the customer off to a payment operator.
 */

const KNOWN_PROVIDERS: Record<string, { label: string; description: string }> = {
  pp_system_default: { label: "Manual payment", description: "Pay on delivery or by bank transfer." },
  pp_stripe_stripe: { label: "Card", description: "Visa, Mastercard and other major cards." },
  "pp_stripe-blik_stripe": { label: "BLIK", description: "Approve the payment in your banking app." },
  "pp_stripe-przelewy24_stripe": { label: "Przelewy24", description: "Fast online bank transfer." },
  pp_paypal_paypal: { label: "PayPal", description: "Pay with your PayPal account." },
};

/** `pp_acme-pay_acme` → "Acme pay" — a readable name for an unknown provider. */
function humanize(id: string): string {
  const core = id.replace(/^pp_/, "").split("_")[0] ?? id;
  const words = core.replace(/[-_]+/g, " ").trim();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : id;
}

export function toPaymentMethodInfo(providerId: string): PaymentMethodInfo {
  const known = KNOWN_PROVIDERS[providerId];
  return known
    ? { id: providerId, label: known.label, description: known.description }
    : { id: providerId, label: humanize(providerId), description: null };
}
