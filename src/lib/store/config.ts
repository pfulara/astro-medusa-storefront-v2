import type { StoreMode } from "./types";

/**
 * The single place that selects the store's operating mode (`mock` or `medusa`).
 *
 * Rule: both variables non-empty after trimming → `medusa`; either missing → `mock`.
 * There is no other switch (e.g. STORE_MODE). A Medusa error in `medusa`
 * mode does NOT change the mode — falling back to mocks is forbidden.
 *
 * The module is a pure function (no environment reads), so it can be tested
 * for all combinations. Env reading: `env.ts`.
 */

export interface StoreEnv {
  backendUrl?: string | undefined;
  publishableKey?: string | undefined;
}

export type StoreConfig =
  | { mode: Extract<StoreMode, "mock"> }
  | { mode: Extract<StoreMode, "medusa">; backendUrl: string; publishableKey: string };

function normalize(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveStoreConfig(env: StoreEnv): StoreConfig {
  const backendUrl = normalize(env.backendUrl);
  const publishableKey = normalize(env.publishableKey);

  if (backendUrl !== null && publishableKey !== null) {
    return { mode: "medusa", backendUrl, publishableKey };
  }
  return { mode: "mock" };
}
