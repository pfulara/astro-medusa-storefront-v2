import { addressToFormValues, readFormValues, type CheckoutFormValues } from "@/lib/store/checkout/details";
import { isJsonObject } from "@/lib/store/validation";
import type { Customer, CustomerAddress } from "@/lib/store/types";

/**
 * Checkout prefill for a logged-in customer (stage 17). The data goes
 * into the HTML of the checkout page (private, `noindex`) as JSON — it is the
 * customer's own data, without the token. Used only when the cart has no data yet;
 * nothing is sent automatically.
 */

export interface CheckoutPrefillAddress {
  id: string;
  label: string;
  values: CheckoutFormValues;
}

export interface CheckoutPrefill {
  /** Initial values: e-mail and profile data + the default address (or the first one). */
  initial: CheckoutFormValues;
  addresses: CheckoutPrefillAddress[];
  /** Address used in `initial`; `null` when the address book is empty. */
  selectedAddressId: string | null;
}

function addressLabel(address: CustomerAddress): string {
  const place = `${address.address1}, ${address.city}`;
  return address.name ? `${address.name} — ${place}` : place;
}

export function buildCheckoutPrefill(customer: Customer, addresses: readonly CustomerAddress[]): CheckoutPrefill {
  const entries = addresses.map((address) => ({
    id: address.id,
    label: addressLabel(address),
    // Address without a phone → the profile phone (the courier needs it anyway).
    values: { email: customer.email, ...addressToFormValues({ ...address, phone: address.phone ?? customer.phone }) },
  }));
  const selected = addresses.find((address) => address.isDefaultShipping) ?? addresses[0] ?? null;
  const fromSelected = selected ? entries.find((entry) => entry.id === selected.id)?.values : undefined;
  const initial: CheckoutFormValues = fromSelected ?? {
    email: customer.email,
    firstName: customer.firstName ?? "",
    lastName: customer.lastName ?? "",
    address1: "",
    address2: "",
    postalCode: "",
    city: "",
    countryCode: "",
    phone: customer.phone ?? "",
  };
  return { initial, addresses: entries, selectedAddressId: selected?.id ?? null };
}

/** Reading the JSON embedded in the page (client side) — narrow shape validation, no casts. */
export function parseCheckoutPrefill(raw: unknown): CheckoutPrefill | null {
  if (!isJsonObject(raw) || !isJsonObject(raw["initial"]) || !Array.isArray(raw["addresses"])) return null;
  const addresses = raw["addresses"].flatMap((entry): CheckoutPrefillAddress[] => {
    if (!isJsonObject(entry) || typeof entry["id"] !== "string" || typeof entry["label"] !== "string" || !isJsonObject(entry["values"])) return [];
    return [{ id: entry["id"], label: entry["label"], values: readFormValues(entry["values"]) }];
  });
  const selected = raw["selectedAddressId"];
  return {
    initial: readFormValues(raw["initial"]),
    addresses,
    selectedAddressId: typeof selected === "string" ? selected : null,
  };
}
