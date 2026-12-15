import { getStoreErrorMessage, httpStatusForStoreError, toStoreError } from "@/lib/store/errors";
import { toolError, type ToolResult } from "../result";

export interface ReadOutput {
  status: number;
  body: ToolResult;
}

/** Store error → a safe message and HTTP status; technical details only in the log. */
export function readFailure(label: string, error: unknown): ReadOutput {
  const storeError = toStoreError(error);
  console.error(`[webmcp] ${label} failed (${storeError.code}): ${storeError.message}`);
  return { status: httpStatusForStoreError(storeError.code), body: toolError(storeError.code, getStoreErrorMessage(storeError.code)) };
}
