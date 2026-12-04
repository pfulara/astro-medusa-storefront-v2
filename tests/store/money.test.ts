import { describe, expect, it } from "vitest";
import { StoreError } from "@/lib/store/errors";
import {
  createMoney,
  currencyFractionDigits,
  formatMoney,
  getPriceRange,
  isPriceRangeSingle,
  toDecimalString,
  toMinorUnits,
} from "@/lib/store/money";

describe("money", () => {
  it("knows the number of decimal places of currencies", () => {
    expect(currencyFractionDigits("pln")).toBe(2);
    expect(currencyFractionDigits("JPY")).toBe(0);
  });

  it("converts major units to the smallest unit without floating-point errors", () => {
    expect(toMinorUnits(429, "pln")).toBe(42900);
    expect(toMinorUnits(348.78, "pln")).toBe(34878);
    expect(toMinorUnits(0.1 + 0.2, "pln")).toBe(30);
    expect(toMinorUnits(1500, "jpy")).toBe(1500);
  });

  it("rejects non-integer and infinite amounts and unknown currencies", () => {
    expect(() => createMoney(429.5, "pln")).toThrow(StoreError);
    expect(() => toMinorUnits(Number.NaN, "pln")).toThrow(StoreError);
    expect(() => createMoney(100, "not-a-currency")).toThrow(StoreError);
  });

  it("normalizes the currency code to lowercase", () => {
    expect(createMoney(100, " PLN ")).toEqual({ amount: 100, currencyCode: "pln" });
  });

  it("computes a price range and rejects mixed currencies", () => {
    const range = getPriceRange([createMoney(45900, "pln"), createMoney(38900, "pln"), createMoney(64900, "pln")]);
    expect(range).toEqual({ min: { amount: 38900, currencyCode: "pln" }, max: { amount: 64900, currencyCode: "pln" } });
    expect(range && isPriceRangeSingle(range)).toBe(false);
    expect(getPriceRange([])).toBeNull();
    expect(() => getPriceRange([createMoney(100, "pln"), createMoney(100, "eur")])).toThrow(StoreError);
  });

  it("formats an amount for display", () => {
    expect(formatMoney(createMoney(42900, "pln"), "en")).toBe("PLN 429.00");
    expect(formatMoney(createMoney(42900, "pln"), "pl-PL")).toBe("429,00 zł");
  });

  it("writes an amount as a decimal number for structured data", () => {
    expect(toDecimalString({ amount: 42900, currencyCode: "pln" })).toBe("429.00");
    expect(toDecimalString({ amount: 5, currencyCode: "pln" })).toBe("0.05");
    expect(toDecimalString({ amount: 123456789, currencyCode: "eur" })).toBe("1234567.89");
    expect(toDecimalString({ amount: 1500, currencyCode: "jpy" })).toBe("1500");
    expect(toDecimalString({ amount: -250, currencyCode: "usd" })).toBe("-2.50");
  });
});
