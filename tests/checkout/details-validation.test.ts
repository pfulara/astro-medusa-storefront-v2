import { describe, expect, it } from "vitest";
import {
  detailsToFormValues,
  postalCodeExample,
  readFormValues,
  validateCheckoutDetails,
} from "@/lib/store/checkout/details";
import { REGION_COUNTRIES, VALID_PL } from "./fixtures";

/** Shared checkout details validation (browser + server). */

const validate = (overrides: Partial<typeof VALID_PL>) => validateCheckoutDetails({ ...VALID_PL, ...overrides }, REGION_COUNTRIES);

describe("validateCheckoutDetails", () => {
  it("valid details → normalized: lowercase email, lowercase country, optional fields as null", () => {
    const result = validate({});
    expect(result).toEqual({
      ok: true,
      details: {
        email: "ada.nowak@example.com",
        shippingAddress: {
          firstName: "Ada",
          lastName: "Nowak",
          address1: "ul. Prosta 1",
          address2: null,
          city: "Warszawa",
          postalCode: "00-950",
          countryCode: "pl",
          phone: null,
        },
      },
    });
  });

  it("empty required fields → a message on each field, optional ones without an error", () => {
    const empty = readFormValues({});
    const result = validateCheckoutDetails(empty, REGION_COUNTRIES);
    if (result.ok) throw new Error("expected errors");
    expect(Object.keys(result.errors).sort()).toEqual(["address1", "city", "countryCode", "email", "firstName", "lastName", "postalCode"]);
    expect(result.errors.email).toBe("Enter your email address.");
  });

  it.each([
    ["email", "ada@", "Enter an email address like name@example.com."],
    ["email", "ada nowak@example.com", "Enter an email address like name@example.com."],
    ["phone", "abc", "Enter a phone number using digits, spaces and an optional leading +."],
    ["postalCode", "00950", "Enter a postal code in the format 00-950."],
    ["countryCode", "fr", "We don't deliver to this country. Choose another one."],
    ["firstName", "x".repeat(81), "First name can be up to 80 characters long."],
  ] as const)("%s = %j → %s", (field, value, message) => {
    const result = validate({ [field]: value });
    if (result.ok) throw new Error("expected error");
    expect(result.errors[field]).toBe(message);
  });

  it("postal code format depends on the country", () => {
    expect(validate({ countryCode: "de", postalCode: "10115" }).ok).toBe(true);
    expect(validate({ countryCode: "de", postalCode: "00-950" }).ok).toBe(false);
    expect(validate({ countryCode: "cz", postalCode: "110 00" }).ok).toBe(true);
    expect(validate({ countryCode: "lt", postalCode: "LT-01100" }).ok).toBe(true);
    expect(postalCodeExample("PL")).toBe("00-950");
    expect(postalCodeExample("fr")).toBeNull();
  });

  it("an optional phone number in international format is accepted", () => {
    const result = validate({ phone: "+48 600 100 200" });
    expect(result.ok && result.details.shippingAddress.phone).toBe("+48 600 100 200");
  });

  it("readFormValues ignores non-strings; detailsToFormValues reverses the normalization", () => {
    expect(readFormValues({ email: 5, city: "Kraków" })).toMatchObject({ email: "", city: "Kraków" });
    const result = validate({ phone: "+48 600 100 200", address2: "m. 4" });
    if (!result.ok) throw new Error("expected success");
    expect(validateCheckoutDetails(detailsToFormValues(result.details), REGION_COUNTRIES)).toEqual(result);
  });
});
