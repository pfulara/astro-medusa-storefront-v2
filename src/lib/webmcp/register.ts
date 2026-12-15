import { toToolError } from "./input";
import type { ToolResult } from "./result";
import { getModelContext, type ModelContext, type ToolAnnotations } from "./support";

/**
 * WebMCP adapter: together with `support.ts` the only place that knows the browser
 * API (`document.modelContext`, Chrome origin trial). The W3C draft still differs
 * from what browsers ship, so a change of the API shape ends here. Without
 * support nothing is registered and the store works as before.
 *
 * Verified on Chrome 159: `registerTool` returns a promise, results are
 * serialized to JSON, and an exception thrown by `execute` reaches the agent only as
 * “Tool execution failed” — which is why a tool always returns a `ToolResult`.
 */

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
  execute(input: unknown, signal: AbortSignal): Promise<ToolResult>;
}

/**
 * Registers a set of tools: all of them or none. Returns a function that
 * removes them; `null` when the browser has no support or rejected a tool.
 */
export async function registerTools(
  tools: readonly WebMcpTool[],
  context: ModelContext | null = getModelContext(),
): Promise<(() => void) | null> {
  if (!context) return null;
  const controller = new AbortController();
  try {
    await Promise.all(
      tools.map((tool) =>
        context.registerTool(
          {
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            ...(tool.annotations ? { annotations: tool.annotations } : {}),
            execute: async (input, options) => {
              try {
                return await tool.execute(input, options?.signal ?? new AbortController().signal);
              } catch (error) {
                return toToolError(error, tool.name);
              }
            },
          },
          { signal: controller.signal },
        ),
      ),
    );
    return () => controller.abort();
  } catch (error) {
    controller.abort();
    console.error(`[webmcp] tools could not be registered: ${error instanceof Error ? error.message : "unknown error"}`);
    return null;
  }
}
