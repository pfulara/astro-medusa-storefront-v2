import {
  EMAIL_PATTERN,
  FIELD_MAX_LENGTH,
  PHONE_PATTERN,
  validateAddress,
  type AddressField,
  type AddressFieldErrors,
} from "../checkout/details";
import type {
  CustomerAddressInput,
  CustomerCredentials,
  CustomerProfileInput,
  CustomerRegistrationInput,
} from "../types";

/**
 * Customer account form validation (stage 17) — the system boundary on the
 * server side. The address uses Checkout rules (`checkout/details.ts`), so an address
 * from the address book always passes Checkout validation.
 *
 * The password is not normalized (spaces are part of it) and never returned to the form.
 */

export const PASSWORD_MIN_LENGTH = 8;
/** The upper limit protects the backend from costly hashing of very long input. */
export const PASSWORD_MAX_LENGTH = 128;
export const ADDRESS_NAME_MAX_LENGTH = 40;

export type FieldErrors<F extends string> = Partial<Record<F, string>>;

export type ValidationResult<T, F extends string> = { ok: true; value: T } | { ok: false; errors: FieldErrors<F> };

/** Reads a form field (`FormData` or object); missing / file → "". */
export function formText(source: FormData, name: string): string {
  const value = source.get(name);
  return typeof value === "string" ? value : "";
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function finish<T, F extends string>(errors: FieldErrors<F>, build: () => T): ValidationResult<T, F> {
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: build() };
}

function checkEmail(value: string): string | null {
  if (value.length === 0) return "Enter your email address.";
  if (value.length > FIELD_MAX_LENGTH.email) return `Email can be up to ${FIELD_MAX_LENGTH.email} characters long.`;
  return EMAIL_PATTERN.test(value) ? null : "Enter an email address like name@example.com.";
}

function checkName(value: string, label: string, field: "firstName" | "lastName"): string | null {
  if (value.length === 0) return `Enter your ${label}.`;
  const max = FIELD_MAX_LENGTH[field];
  return value.length > max ? `${label[0]?.toUpperCase()}${label.slice(1)} can be up to ${max} characters long.` : null;
}

function checkPhone(value: string): string | null {
  if (value.length === 0) return null;
  if (value.length > FIELD_MAX_LENGTH.phone) return `Phone can be up to ${FIELD_MAX_LENGTH.phone} characters long.`;
  return PHONE_PATTERN.test(value) ? null : "Enter a phone number using digits, spaces and an optional leading +.";
}

export type LoginField = "email" | "password";

export function validateLogin(form: FormData): ValidationResult<CustomerCredentials, LoginField> {
  const email = clean(formText(form, "email")).toLowerCase();
  const password = formText(form, "password");
  const errors: FieldErrors<LoginField> = {};
  const emailError = checkEmail(email);
  if (emailError) errors.email = emailError;
  if (password.length === 0) errors.password = "Enter your password.";
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = "Email or password is incorrect.";
  return finish(errors, () => ({ email, password }));
}

export type RegisterField = "email" | "password" | "passwordConfirm" | "firstName" | "lastName";

export function validateRegistration(form: FormData): ValidationResult<CustomerRegistrationInput, RegisterField> {
  const email = clean(formText(form, "email")).toLowerCase();
  const firstName = clean(formText(form, "firstName"));
  const lastName = clean(formText(form, "lastName"));
  const password = formText(form, "password");
  const passwordConfirm = formText(form, "passwordConfirm");
  const errors: FieldErrors<RegisterField> = {};

  const emailError = checkEmail(email);
  if (emailError) errors.email = emailError;
  const firstNameError = checkName(firstName, "first name", "firstName");
  if (firstNameError) errors.firstName = firstNameError;
  const lastNameError = checkName(lastName, "last name", "lastName");
  if (lastNameError) errors.lastName = lastNameError;
  if (password.length < PASSWORD_MIN_LENGTH) errors.password = `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (!errors.password && passwordConfirm !== password) errors.passwordConfirm = "Passwords don't match.";

  return finish(errors, () => ({ email, password, firstName, lastName }));
}

export type ProfileField = "firstName" | "lastName" | "phone";

export function validateProfile(form: FormData): ValidationResult<CustomerProfileInput, ProfileField> {
  const firstName = clean(formText(form, "firstName"));
  const lastName = clean(formText(form, "lastName"));
  const phone = clean(formText(form, "phone"));
  const errors: FieldErrors<ProfileField> = {};
  const firstNameError = checkName(firstName, "first name", "firstName");
  if (firstNameError) errors.firstName = firstNameError;
  const lastNameError = checkName(lastName, "last name", "lastName");
  if (lastNameError) errors.lastName = lastNameError;
  const phoneError = checkPhone(phone);
  if (phoneError) errors.phone = phoneError;
  return finish(errors, () => ({ firstName, lastName, phone: phone || null }));
}

export type AddressFormField = AddressField | "name";

/** Form address field values (to refill after an error). */
export function readAddressForm(form: FormData): Record<AddressFormField, string> & { isDefaultShipping: boolean } {
  return {
    firstName: formText(form, "firstName"),
    lastName: formText(form, "lastName"),
    address1: formText(form, "address1"),
    address2: formText(form, "address2"),
    postalCode: formText(form, "postalCode"),
    city: formText(form, "city"),
    countryCode: formText(form, "countryCode"),
    phone: formText(form, "phone"),
    name: formText(form, "name"),
    isDefaultShipping: formText(form, "isDefaultShipping") === "on",
  };
}

/** `countries` — country codes of the store's regions (the address must be usable in Checkout). */
export function validateAddressForm(
  form: FormData,
  countries: readonly string[],
): ValidationResult<CustomerAddressInput, AddressFormField> {
  const values = readAddressForm(form);
  const name = clean(values.name);
  const result = validateAddress(values, countries);
  const errors: AddressFieldErrors & FieldErrors<"name"> = result.ok ? {} : { ...result.errors };
  if (name.length > ADDRESS_NAME_MAX_LENGTH) errors.name = `Address name can be up to ${ADDRESS_NAME_MAX_LENGTH} characters long.`;
  if (!result.ok || errors.name) return { ok: false, errors };
  return { ok: true, value: { ...result.address, name: name || null, isDefaultShipping: values.isDefaultShipping } };
}
