import { expect, type Page } from "@playwright/test";

/** Calls tools through the browser's own WebMCP API — requires the launch flag below. */
export const WEBMCP_LAUNCH = { args: ["--enable-blink-features=WebMCP"] };

export type ToolOutput = Record<string, unknown> & { ok: boolean };

interface PageModelContext {
  getTools(): Promise<{ name: string }[]>;
  executeTool(tool: { name: string }, input: object, options?: { signal: AbortSignal }): Promise<string>;
}

export function toolNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const context = Reflect.get(document, "modelContext") as PageModelContext;
    return (await context.getTools()).map((tool) => tool.name).sort();
  });
}

/** `abortAfter` — the agent gives up after this many milliseconds. */
export async function callTool(page: Page, name: string, input: object = {}, abortAfter?: number): Promise<ToolOutput> {
  // Tools are registered after the page scripts load.
  await expect.poll(() => toolNames(page)).toContain(name);
  const text = await page.evaluate(
    async ([toolName, toolInput, delay]) => {
      const context = Reflect.get(document, "modelContext") as PageModelContext;
      const tool = (await context.getTools()).find((candidate) => candidate.name === toolName);
      if (!tool) throw new Error(`no tool ${toolName}`);
      const controller = new AbortController();
      if (delay !== null) setTimeout(() => controller.abort(), delay);
      try {
        return await context.executeTool(tool, toolInput, { signal: controller.signal });
      } catch (error) {
        return JSON.stringify({ ok: false, thrown: String(error) });
      }
    },
    [name, input, abortAfter ?? null] as const,
  );
  return JSON.parse(text) as ToolOutput;
}
