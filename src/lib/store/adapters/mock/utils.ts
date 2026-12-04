/**
 * Copy of the data returned by the mock adapter — consumers cannot modify
 * the adapter's remembered state or the imported JSON objects.
 */
export function clone<T>(value: T): T {
  return structuredClone(value);
}

export { assertValidPagination } from "../shared/catalog-data";
