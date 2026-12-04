import { describe, expect, it } from "vitest";
import { resolveStoreConfig } from "@/lib/store/config";

describe("resolveStoreConfig — mode selection for every env combination", () => {
  const URL = "http://localhost:9000";
  const KEY = "pk_test_123";

  it.each([
    { name: "neither variable", env: {}, mode: "mock" },
    { name: "only BACKEND_URL", env: { backendUrl: URL }, mode: "mock" },
    { name: "only PUBLISHABLE_KEY", env: { publishableKey: KEY }, mode: "mock" },
    { name: "empty BACKEND_URL", env: { backendUrl: "", publishableKey: KEY }, mode: "mock" },
    { name: "empty PUBLISHABLE_KEY", env: { backendUrl: URL, publishableKey: "" }, mode: "mock" },
    { name: "whitespace only", env: { backendUrl: "   ", publishableKey: "\t\n" }, mode: "mock" },
    { name: "whitespace in one variable", env: { backendUrl: URL, publishableKey: "  " }, mode: "mock" },
    { name: "both set", env: { backendUrl: URL, publishableKey: KEY }, mode: "medusa" },
  ] as const)("$name → $mode", ({ env, mode }) => {
    expect(resolveStoreConfig(env).mode).toBe(mode);
  });

  it("in medusa mode returns the trimmed values", () => {
    expect(resolveStoreConfig({ backendUrl: `  ${URL} `, publishableKey: ` ${KEY}\n` })).toEqual({
      mode: "medusa",
      backendUrl: URL,
      publishableKey: KEY,
    });
  });
});
