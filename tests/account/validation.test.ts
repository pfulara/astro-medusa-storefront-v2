import { describe, expect, it } from "vitest";
import { validateAddress } from "@/lib/store/checkout/details";
import { validateAddressForm, validateLogin, validateProfile, validateRegistration } from "@/lib/store/customer/validation";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const ADDRESS = { firstName: "Ada", lastName: "Nowak", address1: "Prosta 1", address2: "", postalCode: "00-950", city: "Warszawa", countryCode: "pl", phone: "" };

describe("account form validation", () => {
  it("login: email normalized, password unchanged", () => {
    expect(validateLogin(form({ email: "  Ada@Example.COM ", password: " secret " }))).toEqual({
      ok: true,
      value: { email: "ada@example.com", password: " secret " },
    });
    expect(validateLogin(form({ email: "nope", password: "" }))).toEqual({
      ok: false,
      errors: { email: expect.any(String), password: "Enter your password." },
    });
  });

  it("registration: required fields, min. 8 password characters, confirmation match", () => {
    const valid = { email: "jan@example.com", firstName: " Jan ", lastName: "Kowalski", password: "long-password", passwordConfirm: "long-password" };
    expect(validateRegistration(form(valid))).toEqual({
      ok: true,
      value: { email: "jan@example.com", password: "long-password", firstName: "Jan", lastName: "Kowalski" },
    });
    const short = validateRegistration(form({ ...valid, password: "short", passwordConfirm: "short" }));
    expect(short.ok === false && short.errors.password).toBe("Use at least 8 characters.");
    const mismatch = validateRegistration(form({ ...valid, passwordConfirm: "other-password" }));
    expect(mismatch.ok === false && mismatch.errors.passwordConfirm).toBe("Passwords don't match.");
    const empty = validateRegistration(form({}));
    expect(empty.ok === false && Object.keys(empty.errors).sort()).toEqual(["email", "firstName", "lastName", "password"]);
  });

  it("profile: phone optional, but valid", () => {
    expect(validateProfile(form({ firstName: "Ada", lastName: "Nowak", phone: "" }))).toEqual({
      ok: true,
      value: { firstName: "Ada", lastName: "Nowak", phone: null },
    });
    const bad = validateProfile(form({ firstName: "Ada", lastName: "Nowak", phone: "call me" }));
    expect(bad.ok === false && bad.errors.phone).toBeTruthy();
  });

  it("address: same rules as Checkout (country postal code, country from regions)", () => {
    expect(validateAddress(ADDRESS, ["pl"])).toMatchObject({ ok: true, address: { postalCode: "00-950", address2: null, phone: null } });
    const wrongPostal = validateAddress({ ...ADDRESS, postalCode: "00950" }, ["pl"]);
    expect(wrongPostal.ok === false && wrongPostal.errors.postalCode).toBe("Enter a postal code in the format 00-950.");
    const wrongCountry = validateAddress(ADDRESS, ["de"]);
    expect(wrongCountry.ok === false && wrongCountry.errors.countryCode).toBeTruthy();
  });

  it("address form: name and default address", () => {
    expect(validateAddressForm(form({ ...ADDRESS, name: " Home ", isDefaultShipping: "on" }), ["pl"])).toMatchObject({
      ok: true,
      value: { name: "Home", isDefaultShipping: true, city: "Warszawa" },
    });
    expect(validateAddressForm(form({ ...ADDRESS }), ["pl"])).toMatchObject({ ok: true, value: { name: null, isDefaultShipping: false } });
    const longName = validateAddressForm(form({ ...ADDRESS, name: "x".repeat(41) }), ["pl"]);
    expect(longName.ok === false && longName.errors.name).toBeTruthy();
  });
});
