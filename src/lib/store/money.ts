import { StoreError } from "./errors";
import type { Money, PriceRange } from "./types";

/**
 * The single place for money logic: conversion to the smallest unit,
 * comparison and formatting. Calculations are done on integers.
 */

const fractionDigitsCache = new Map<string, number>();

/** Number of currency decimal places per ISO 4217 (PLN → 2, JPY → 0). */
export function currencyFractionDigits(currencyCode: string): number {
  const code = currencyCode.toUpperCase();
  const cached = fractionDigitsCache.get(code);
  if (cached !== undefined) return cached;

  let digits: number;
  try {
    digits = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  } catch (error) {
    throw new StoreError("invalid_data", `Unknown currency code "${currencyCode}"`, { cause: error });
  }
  fractionDigitsCache.set(code, digits);
  return digits;
}

/**
 * Conversion of an amount in major units (e.g. 429 or 348.78 PLN — Medusa v2 and mock
 * format) to an integer in the smallest unit (42900 / 34878 grosz).
 * Rounding removes binary representation artifacts (348.78 * 100 = 34877.999…).
 */
export function toMinorUnits(amount: number, currencyCode: string): number {
  if (!Number.isFinite(amount)) {
    throw new StoreError("invalid_data", `Amount must be a finite number, received ${String(amount)}`);
  }
  const factor = 10 ** currencyFractionDigits(currencyCode);
  return Math.round(amount * factor);
}

export function createMoney(amount: number, currencyCode: string): Money {
  if (!Number.isSafeInteger(amount)) {
    throw new StoreError("invalid_data", `Money amount must be an integer in minor units, received ${amount}`);
  }
  const code = currencyCode.trim().toLowerCase();
  currencyFractionDigits(code);
  return { amount, currencyCode: code };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currencyCode !== b.currencyCode) {
    throw new StoreError(
      "invalid_data",
      `Cannot compare amounts in different currencies (${a.currencyCode}, ${b.currencyCode})`,
    );
  }
}

export function compareMoney(a: Money, b: Money): number {
  assertSameCurrency(a, b);
  return a.amount - b.amount;
}

/** Price range; `null` for an empty list. All amounts must be in the same currency. */
export function getPriceRange(amounts: readonly Money[]): PriceRange | null {
  const [first, ...rest] = amounts;
  if (!first) return null;
  let min = first;
  let max = first;
  for (const amount of rest) {
    if (compareMoney(amount, min) < 0) min = amount;
    if (compareMoney(amount, max) > 0) max = amount;
  }
  return { min: { ...min }, max: { ...max } };
}

export function isPriceRangeSingle(range: PriceRange): boolean {
  return range.min.amount === range.max.amount;
}

/** Formatting for presentation only (division happens only at display time). */
export function formatMoney(money: Money, locale: string): string {
  const digits = currencyFractionDigits(money.currencyCode);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: money.currencyCode.toUpperCase(),
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(money.amount / 10 ** digits);
}

/**
 * Amount as a decimal number in major units, without thousands separators
 * (`42900` PLN → `"429.00"`) — a structured data format (schema.org, Open Graph).
 * Built from integers, without floating-point division.
 */
export function toDecimalString(money: Money): string {
  const digits = currencyFractionDigits(money.currencyCode);
  const sign = money.amount < 0 ? "-" : "";
  const absolute = String(Math.abs(money.amount)).padStart(digits + 1, "0");
  if (digits === 0) return `${sign}${absolute}`;
  return `${sign}${absolute.slice(0, -digits)}.${absolute.slice(-digits)}`;
}
