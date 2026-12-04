import { getStoreErrorMessage, toStoreError, type StoreErrorCode } from "../errors";

/**
 * Result of loading a page fragment. An error is an explicit state to render
 * (ErrorState) — it is never turned into an empty list or fallback data.
 */
export type LoadResult<T> =
  | { status: "ok"; data: T }
  | { status: "error"; error: { code: StoreErrorCode; message: string } };

/**
 * Runs an operation and turns an exception into a `LoadResult` with a safe message.
 * Technical details go only to the server log.
 */
export async function settle<T>(label: string, operation: () => Promise<T>): Promise<LoadResult<T>> {
  try {
    return { status: "ok", data: await operation() };
  } catch (error) {
    const storeError = toStoreError(error);
    console.error(`[store] ${label} failed (${storeError.code}): ${storeError.message}`);
    return { status: "error", error: { code: storeError.code, message: getStoreErrorMessage(storeError.code) } };
  }
}
