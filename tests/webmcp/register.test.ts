import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolInput, ToolInputError } from "@/lib/webmcp/input";
import { registerTools, type WebMcpTool } from "@/lib/webmcp/register";
import { getModelContext, type ModelContext } from "@/lib/webmcp/support";

type Registered = Parameters<ModelContext["registerTool"]>[0];

function fakeContext(reject?: string) {
  const tools = new Map<string, Registered>();
  const context: ModelContext = {
    registerTool: async (tool, { signal }) => {
      if (tool.name === reject) throw new Error("rejected");
      tools.set(tool.name, tool);
      signal.addEventListener("abort", () => tools.delete(tool.name));
    },
  };
  return { context, tools };
}

const tool = (name: string, execute: WebMcpTool["execute"] = async () => ({ ok: true })): WebMcpTool => ({
  name,
  description: name,
  inputSchema: { type: "object" },
  execute,
});

afterEach(() => vi.restoreAllMocks());

describe("registerTools", () => {
  it("does nothing without browser support", async () => {
    expect(getModelContext({})).toBeNull();
    expect(getModelContext({ modelContext: {} })).toBeNull();
    expect(await registerTools([tool("a")], null)).toBeNull();
  });

  it("registers the set and removes it on request", async () => {
    const { context, tools } = fakeContext();
    const unregister = await registerTools([tool("a"), tool("b")], context);
    expect([...tools.keys()]).toEqual(["a", "b"]);
    unregister?.();
    expect(tools.size).toBe(0);
  });

  it("one rejected tool → none stay registered", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { context, tools } = fakeContext("b");
    expect(await registerTools([tool("a"), tool("b")], context)).toBeNull();
    expect(tools.size).toBe(0);
  });

  it("an exception becomes a result: input errors explain themselves, others do not leak details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { context, tools } = fakeContext();
    await registerTools(
      [
        tool("input", async () => {
          throw new ToolInputError(`"handle" is required.`);
        }),
        tool("crash", async () => {
          throw new Error("secret detail");
        }),
      ],
      context,
    );
    expect(await tools.get("input")?.execute({})).toEqual({ ok: false, error: { code: "invalid_input", message: `"handle" is required.` } });
    expect(JSON.stringify(await tools.get("crash")?.execute({}))).not.toContain("secret detail");
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("ToolInput", () => {
  it("rejects a non-object and unknown arguments", () => {
    expect(() => ToolInput.read("x", [])).toThrow(/Expected an object/);
    expect(() => ToolInput.read({ a: 1, b: 2 }, ["a"])).toThrow(/Unknown argument: b/);
    expect(ToolInput.read(undefined, []).has("a")).toBe(false);
  });

  it("checks types and ranges", () => {
    const input = ToolInput.read({ n: 1.5, big: 11, text: 5, flag: "yes", list: [1], blank: " " }, ["n", "big", "text", "flag", "list", "blank"]);
    expect(() => input.integer("n", { min: 1, max: 10 })).toThrow(/whole number/);
    expect(() => input.integer("big", { min: 1, max: 10 })).toThrow(/from 1 to 10/);
    expect(() => input.text("text")).toThrow(/must be a string/);
    expect(() => input.text("blank")).toThrow(/required/);
    expect(() => input.flag("flag")).toThrow(/true or false/);
    expect(() => input.list("list")).toThrow(/list of strings/);
  });
});
