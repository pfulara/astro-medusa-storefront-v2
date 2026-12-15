import type { CheckoutDetails, ShippingAddress } from "../types";

/**
 * Checkout data validation — one module for the browser (per-field messages)
 * and the server (system boundary). No dependencies beyond types, so it can
 * be safely bundled into the client script.
 *
 * The data scope is minimal (privacy by design): contact and shipping address.
 * No payment data.
 */

export const CHECKOUT_FIELDS = [
  "email",
  "firstName",
  "lastName",
  "address1",
  "address2",
  "postalCode",
  "city",
  "countryCode",
  "phone",
] as const;

export type CheckoutField = (typeof CHECKOUT_FIELDS)[number];

/** Raw form values (e.g. from `FormData`). */
export type CheckoutFormValues = Record<CheckoutField, string>;

export type CheckoutFieldErrors = Partial<Record<CheckoutField, string>>;

export type DetailsValidationResult =
  | { ok: true; details: CheckoutDetails }
  | { ok: false; errors: CheckoutFieldErrors };

export const FIELD_MAX_LENGTH: Record<CheckoutField, number> = {
  email: 254,
  firstName: 80,
  lastName: 80,
  address1: 120,
  address2: 120,
  postalCode: 12,
  city: 80,
  countryCode: 2,
  phone: 20,
};

export const OPTIONAL_CHECKOUT_FIELDS: ReadonlySet<CheckoutField> = new Set(["address2", "phone"]);

const REQUIRED_MESSAGES: Record<CheckoutField, string> = {
  email: "Enter your email address.",
  firstName: "Enter your first name.",
  lastName: "Enter your last name.",
  address1: "Enter your street address.",
  address2: "",
  postalCode: "Enter your postal code.",
  city: "Enter your city.",
  countryCode: "Choose a country.",
  phone: "",
};

const FIELD_LABELS: Record<CheckoutField, string> = {
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
  address1: "Street address",
  address2: "Apartment, suite, etc.",
  postalCode: "Postal code",
  city: "City",
  countryCode: "Country",
  phone: "Phone",
};

/** A reasonable, non-RFC address check: local part, @, domain with a dot. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{5,18}[0-9]$/;

/** Postal code formats for the demo region's countries; others use a generic pattern. */
const POSTAL_CODES: Record<string, { pattern: RegExp; example: string }> = {
  pl: { pattern: /^\d{2}-\d{3}$/, example: "00-950" },
  de: { pattern: /^\d{5}$/, example: "10115" },
  cz: { pattern: /^\d{3} ?\d{2}$/, example: "110 00" },
  sk: { pattern: /^\d{3} ?\d{2}$/, example: "811 01" },
  lt: { pattern: /^(LT-)?\d{5}$/i, example: "01100" },
};
const GENERIC_POSTAL_CODE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/;

/** Format example for the field hint; `null` for countries without a known format. */
export function postalCodeExample(countryCode: string): string | null {
  return POSTAL_CODES[countryCode.toLowerCase()]?.example ?? null;
}

/** Whitespace normalization (multiple spaces → one, no leading/trailing spaces). */
function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function validateField(field: CheckoutField, value: string, countryCode: string, countries: readonly string[]): string | null {
  if (value.length === 0) return OPTIONAL_CHECKOUT_FIELDS.has(field) ? null : REQUIRED_MESSAGES[field];
  if (value.length > FIELD_MAX_LENGTH[field]) {
    return `${FIELD_LABELS[field]} can be up to ${FIELD_MAX_LENGTH[field]} characters long.`;
  }
  switch (field) {
    case "email":
      return EMAIL_PATTERN.test(value) ? null : "Enter an email address like name@example.com.";
    case "phone":
      return PHONE_PATTERN.test(value) ? null : "Enter a phone number using digits, spaces and an optional leading +.";
    case "countryCode":
      return countries.includes(value) ? null : "We don't deliver to this country. Choose another one.";
    case "postalCode": {
      const format = POSTAL_CODES[countryCode];
      if (format) return format.pattern.test(value) ? null : `Enter a postal code in the format ${format.example}.`;
      return GENERIC_POSTAL_CODE.test(value) ? null : "Enter a valid postal code.";
    }
    default:
      return null;
  }
}

/** Builds the complete set of field values — no casts, the compiler checks all keys. */
function mapFields(read: (field: CheckoutField) => string): CheckoutFormValues {
  return {
    email: read("email"),
    firstName: read("firstName"),
    lastName: read("lastName"),
    address1: read("address1"),
    address2: read("address2"),
    postalCode: read("postalCode"),
    city: read("city"),
    countryCode: read("countryCode"),
    phone: read("phone"),
  };
}

/** Reads field values from any object (e.g. untrusted request body); missing / non-string → "". */
export function readFormValues(source: Record<string, unknown>): CheckoutFormValues {
  return mapFields((field) => {
    const value = source[field];
    return typeof value === "string" ? value : "";
  });
}

/**
 * Validates form values. `countries` — country codes of the cart's region
 * (lowercase). Returns normalized data or per-field messages.
 */
export function validateCheckoutDetails(
  input: CheckoutFormValues,
  countries: readonly string[],
): DetailsValidationResult {
  const values = normalizeValues(input);
  const errors = collectErrors(values, CHECKOUT_FIELDS, countries);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, details: { email: values.email, shippingAddress: toAddress(values) } };
}

function normalizeValues(input: CheckoutFormValues): CheckoutFormValues {
  const values = mapFields((field) => clean(input[field]));
  values.email = values.email.toLowerCase();
  values.countryCode = values.countryCode.toLowerCase();
  values.postalCode = values.postalCode.toUpperCase();
  return values;
}

function collectErrors<F extends CheckoutField>(
  values: CheckoutFormValues,
  fields: readonly F[],
  countries: readonly string[],
): Partial<Record<F, string>> {
  const errors: Partial<Record<F, string>> = {};
  for (const field of fields) {
    const error = validateField(field, values[field], values.countryCode, countries);
    if (error) errors[field] = error;
  }
  return errors;
}

function toAddress(values: CheckoutFormValues): ShippingAddress {
  return {
    firstName: values.firstName,
    lastName: values.lastName,
    address1: values.address1,
    address2: values.address2 || null,
    city: values.city,
    postalCode: values.postalCode,
    countryCode: values.countryCode,
    phone: values.phone || null,
  };
}

/** Address fields (without email) — shared by Checkout and the address book (stage 17). */
export const ADDRESS_FIELDS = CHECKOUT_FIELDS.filter((field): field is Exclude<CheckoutField, "email"> => field !== "email");

export type AddressField = (typeof ADDRESS_FIELDS)[number];

export type AddressFormValues = Record<AddressField, string>;

export type AddressFieldErrors = Partial<Record<AddressField, string>>;

export type AddressValidationResult = { ok: true; address: ShippingAddress } | { ok: false; errors: AddressFieldErrors };

/** Validation of the address alone, with the same rules as in Checkout. */
export function validateAddress(input: AddressFormValues, countries: readonly string[]): AddressValidationResult {
  const values = normalizeValues({ ...input, email: "" });
  const errors = collectErrors(values, ADDRESS_FIELDS, countries);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, address: toAddress(values) };
}

/** Domain address → form field values. */
export function addressToFormValues(address: ShippingAddress): AddressFormValues {
  return {
    firstName: address.firstName,
    lastName: address.lastName,
    address1: address.address1,
    address2: address.address2 ?? "",
    postalCode: address.postalCode,
    city: address.city,
    countryCode: address.countryCode,
    phone: address.phone ?? "",
  };
}

/** Domain data → form values (prefilling fields with saved data). */
export function detailsToFormValues(details: CheckoutDetails): CheckoutFormValues {
  return { email: details.email, ...addressToFormValues(details.shippingAddress) };
}
