import { StoreError } from "./errors";

/**
 * Narrow, typed functions for reading external data (mock JSON, Store API
 * responses). Every contract violation ends in `StoreError("invalid_data")`
 * with the field path — no `any` and no `as` casts.
 */

export type JsonObject = Record<string, unknown>;

function fail(path: string, expected: string, value: unknown): never {
  const received = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  throw new StoreError("invalid_data", `Invalid data at "${path}": expected ${expected}, received ${received}`);
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asObject(value: unknown, path: string): JsonObject {
  if (!isJsonObject(value)) fail(path, "object", value);
  return value;
}

export function readString(source: JsonObject, key: string, path: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.trim().length === 0) fail(`${path}.${key}`, "non-empty string", value);
  return value;
}

/** Missing field, `null` or empty string → `null`. */
export function readOptionalString(source: JsonObject, key: string, path: string): string | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`${path}.${key}`, "string or null", value);
  return value.trim().length > 0 ? value : null;
}

export function readNumber(source: JsonObject, key: string, path: string): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${path}.${key}`, "finite number", value);
  return value;
}

export function readOptionalNumber(source: JsonObject, key: string, path: string): number | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${path}.${key}`, "finite number or null", value);
  return value;
}

export function readOptionalInteger(source: JsonObject, key: string, path: string): number | null {
  const value = readOptionalNumber(source, key, path);
  if (value !== null && !Number.isInteger(value)) fail(`${path}.${key}`, "integer or null", value);
  return value;
}

export function readInteger(source: JsonObject, key: string, path: string): number {
  const value = readNumber(source, key, path);
  if (!Number.isInteger(value)) fail(`${path}.${key}`, "integer", value);
  return value;
}

export function readOptionalBoolean(source: JsonObject, key: string, path: string): boolean | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "boolean") fail(`${path}.${key}`, "boolean or null", value);
  return value;
}

export function readArray(source: JsonObject, key: string, path: string): unknown[] {
  const value = source[key];
  if (!Array.isArray(value)) fail(`${path}.${key}`, "array", value);
  return value;
}

/** Missing field or `null` → empty array. */
export function readOptionalArray(source: JsonObject, key: string, path: string): unknown[] {
  const value = source[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${path}.${key}`, "array or null", value);
  return value;
}

export function readStringArray(source: JsonObject, key: string, path: string): string[] {
  return readOptionalArray(source, key, path).map((item, index) => {
    if (typeof item !== "string" || item.length === 0) fail(`${path}.${key}[${index}]`, "non-empty string", item);
    return item;
  });
}

export function readOptionalObject(source: JsonObject, key: string, path: string): JsonObject | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  return asObject(value, `${path}.${key}`);
}

/** A value from an allowed set (e.g. section type, promotion status). */
export function readEnum<T extends string>(
  source: JsonObject,
  key: string,
  allowed: readonly T[],
  path: string,
): T {
  const value = readString(source, key, path);
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) fail(`${path}.${key}`, `one of ${allowed.join(", ")}`, value);
  return match;
}

/** ISO 8601 date (validated), `null` when missing. */
export function readOptionalIsoDate(source: JsonObject, key: string, path: string): string | null {
  const value = readOptionalString(source, key, path);
  if (value !== null && Number.isNaN(Date.parse(value))) fail(`${path}.${key}`, "ISO 8601 date", value);
  return value;
}
