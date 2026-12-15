import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests (stage 12) run the built Node server (`dist/server/entry.mjs`)
 * in two instances from the same build — the mode is read from env at runtime:
 *
 * - `mock`: without BACKEND_URL / PUBLISHABLE_KEY → local JSONs,
 * - `medusa-down`: both envs set, backend unreachable (port 9 on loopback).
 *   Verifies that a Medusa failure yields an error state, not a fallback to mocks.
 *
 * A running Medusa is NOT required. Build: `npm run test:e2e` (builds before the tests).
 */

const MOCK_PORT = 4410;
const MEDUSA_DOWN_PORT = 4411;
/** As `medusa-down`, with agents allowed to place orders (`WEBMCP_PLACE_ORDER=true`). */
const AGENT_ORDERS_PORT = 4412;
const UNREACHABLE_BACKEND = "http://127.0.0.1:9";

const serverEnv = (port: number, extra: Record<string, string>): Record<string, string> => ({
  HOST: "127.0.0.1",
  PORT: String(port),
  ...extra,
});

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // No CI-dependent settings (the project has no pipeline or @types/node yet).
  forbidOnly: true,
  retries: 0,
  reporter: [["list"]],
  use: {
    trace: "retain-on-failure",
    // The browser ignores clicks during a page transition; motion itself is covered by page-transitions.spec.ts.
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [
    {
      name: "mock",
      testMatch: /mock\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${MOCK_PORT}` },
    },
    {
      name: "responsive",
      testMatch: /responsive\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${MOCK_PORT}` },
    },
    {
      name: "medusa-down",
      testMatch: /medusa-down\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${MEDUSA_DOWN_PORT}` },
    },
    {
      name: "agent-orders",
      testMatch: /agent-orders\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${AGENT_ORDERS_PORT}` },
    },
  ],
  webServer: [
    {
      command: "node dist/server/entry.mjs",
      url: `http://127.0.0.1:${MOCK_PORT}/style-guide`,
      // Explicitly empty values: variables from the developer's shell must not change the test mode.
      env: serverEnv(MOCK_PORT, { BACKEND_URL: "", PUBLISHABLE_KEY: "" }),
      reuseExistingServer: false,
    },
    {
      command: "node dist/server/entry.mjs",
      url: `http://127.0.0.1:${MEDUSA_DOWN_PORT}/style-guide`,
      env: serverEnv(MEDUSA_DOWN_PORT, { BACKEND_URL: UNREACHABLE_BACKEND, PUBLISHABLE_KEY: "pk_e2e_test", WEBMCP_PLACE_ORDER: "" }),
      reuseExistingServer: false,
    },
    {
      command: "node dist/server/entry.mjs",
      url: `http://127.0.0.1:${AGENT_ORDERS_PORT}/style-guide`,
      env: serverEnv(AGENT_ORDERS_PORT, { BACKEND_URL: UNREACHABLE_BACKEND, PUBLISHABLE_KEY: "pk_e2e_test", WEBMCP_PLACE_ORDER: "true" }),
      reuseExistingServer: false,
    },
  ],
});
