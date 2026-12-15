import type { ToolResult } from "./result";

/**
 * WebMCP detection and the part of the browser API the store uses. Separate from
 * `register.ts`, because every page loads this module, also without WebMCP.
 */

/** Hints for the agent; they are not a security mechanism. */
export interface ToolAnnotations {
  readOnlyHint?: boolean;
  /** An action with serious consequences — the browser may ask the user for consent. */
  consequentialHint?: boolean;
}

interface ModelContextTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<ToolResult>;
}

export interface ModelContext {
  registerTool(tool: ModelContextTool, options: { signal: AbortSignal }): Promise<void>;
}

export function getModelContext(target: object = document): ModelContext | null {
  const context: unknown = Reflect.get(target, "modelContext");
  if (typeof context !== "object" || context === null) return null;
  // Browser API without TypeScript types — we check the only method we use.
  return typeof Reflect.get(context, "registerTool") === "function" ? (context as ModelContext) : null;
}
