import { BACKEND_URL, PUBLISHABLE_KEY } from "astro:env/server";
import { resolveStoreConfig, type StoreConfig } from "./config";

/**
 * Reads configuration from `astro:env/server` — server side only.
 * The variables are declared in `astro.config.mjs` as optional server secrets,
 * so they do not reach client code.
 */
export function getStoreConfig(): StoreConfig {
  return resolveStoreConfig({ backendUrl: BACKEND_URL, publishableKey: PUBLISHABLE_KEY });
}
