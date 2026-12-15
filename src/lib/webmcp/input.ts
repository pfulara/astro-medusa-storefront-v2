import { toolError, type ToolErrorResult } from "./result";

/**
 * Strict validation of tool input. The JSON schema is only a hint for the model
 * — browsers do not guarantee that the arguments match it.
 */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

/** Exception → result. Details of unexpected errors stay in the console, without the tool input. */
export function toToolError(error: unknown, toolName: string): ToolErrorResult {
  if (error instanceof ToolInputError) return toolError("invalid_input", error.message);
  console.error(`[webmcp] ${toolName} failed: ${error instanceof Error ? error.message : "unknown error"}`);
  return toolError("unexpected", "Something went wrong on the page. Read the current state again before retrying.");
}

const MAX_TEXT_LENGTH = 512;
const MAX_LIST_LENGTH = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class ToolInput {
  private constructor(private readonly source: Record<string, unknown>) {}

  static read(raw: unknown, allowed: readonly string[]): ToolInput {
    const source = raw === undefined || raw === null ? {} : raw;
    if (!isRecord(source)) throw new ToolInputError("Expected an object with named arguments.");
    const unknown = Object.keys(source).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      throw new ToolInputError(`Unknown argument: ${unknown.join(", ")}. Allowed: ${allowed.join(", ") || "none"}.`);
    }
    return new ToolInput(source);
  }

  has(key: string): boolean {
    return this.source[key] !== undefined && this.source[key] !== null;
  }

  optionalText(key: string): string | null {
    if (!this.has(key)) return null;
    const value = this.source[key];
    if (typeof value !== "string") throw new ToolInputError(`"${key}" must be a string.`);
    if (value.length > MAX_TEXT_LENGTH) throw new ToolInputError(`"${key}" is too long.`);
    return value.trim();
  }

  text(key: string): string {
    const value = this.optionalText(key);
    if (!value) throw new ToolInputError(`"${key}" is required.`);
    return value;
  }

  choice<T extends string>(key: string, values: readonly T[]): T | null {
    const value = this.optionalText(key);
    if (value === null) return null;
    const match = values.find((candidate) => candidate === value);
    if (match === undefined) throw new ToolInputError(`"${key}" must be one of: ${values.join(", ")}.`);
    return match;
  }

  integer(key: string, range: { min: number; max: number }): number | null {
    if (!this.has(key)) return null;
    const value = this.source[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < range.min || value > range.max) {
      throw new ToolInputError(`"${key}" must be a whole number from ${range.min} to ${range.max}.`);
    }
    return value;
  }

  flag(key: string): boolean {
    if (!this.has(key)) return false;
    const value = this.source[key];
    if (typeof value !== "boolean") throw new ToolInputError(`"${key}" must be true or false.`);
    return value;
  }

  list(key: string): string[] {
    if (!this.has(key)) return [];
    const value = this.source[key];
    if (!Array.isArray(value) || !value.every((item): item is string => typeof item === "string")) {
      throw new ToolInputError(`"${key}" must be a list of strings.`);
    }
    if (value.length > MAX_LIST_LENGTH) throw new ToolInputError(`"${key}" can have up to ${MAX_LIST_LENGTH} values.`);
    return value.map((item) => item.trim()).filter((item) => item !== "");
  }

  /** Name → text map, e.g. `{ "Size": "42" }`. */
  textMap(key: string): Record<string, string> {
    if (!this.has(key)) return {};
    const value = this.source[key];
    if (!isRecord(value)) throw new ToolInputError(`"${key}" must be an object.`);
    const result: Record<string, string> = {};
    for (const [name, text] of Object.entries(value)) {
      if (typeof text !== "string") throw new ToolInputError(`"${key}.${name}" must be a string.`);
      result[name] = text.trim();
    }
    return result;
  }
}
