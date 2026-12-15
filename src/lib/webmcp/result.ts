/**
 * Result shared by all WebMCP tools. An error is a regular result with a
 * message that tells the agent what to do next.
 */

export interface ToolErrorResult {
  ok: false;
  error: { code: string; message: string; field_errors?: Record<string, string> };
}

export type ToolResult = ({ ok: true } & Record<string, unknown>) | ToolErrorResult;

export function toolError(code: string, message: string, fieldErrors?: Record<string, string>): ToolErrorResult {
  return { ok: false, error: { code, message, ...(fieldErrors ? { field_errors: fieldErrors } : {}) } };
}

/** `Intl` separates the currency with a non-breaking space; agents repeat amounts with a regular one. */
export function plainText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function plainTextOrNull(text: string | null): string | null {
  return text === null ? null : plainText(text);
}
