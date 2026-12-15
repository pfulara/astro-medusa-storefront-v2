import { toolError, type ToolResult } from "./result";

/** Reads a store endpoint that already answers with a `ToolResult` (`/api/catalog`, `/api/products/…`, `/api/account/orders`). */
export async function fetchToolResult(path: string, signal: AbortSignal): Promise<ToolResult> {
  let raw: unknown;
  try {
    const response = await fetch(path, { headers: { accept: "application/json" }, credentials: "same-origin", signal });
    raw = await response.json();
  } catch (error) {
    if (signal.aborted) return toolError("cancelled", "The request was cancelled.");
    console.error(`[webmcp] request failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return toolError("network", "The store could not be reached. Try again in a moment.");
  }
  if (typeof raw !== "object" || raw === null || typeof Reflect.get(raw, "ok") !== "boolean") {
    return toolError("unexpected", "The store returned an unexpected response.");
  }
  // Our own endpoint from the same build — after the shape check we trust its type.
  return raw as ToolResult;
}

export type ReadStore = typeof fetchToolResult;
