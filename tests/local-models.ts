import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * The demo 3D models in `private/` are optional in a clone (their license is unconfirmed,
 * so a public copy of the repository may ship without them). Without the files the store
 * still works — products fall back to the photo gallery — so tests that need the real
 * GLB files skip themselves instead of failing. Shared by Vitest and Playwright, hence
 * no `@/` imports: both runners start in the project root, so paths are resolved from the cwd.
 */

export const LOCAL_MODELS_SKIP_REASON = "demo 3D models are missing from private/models/sneakers";

/** Path of a local model file for a manifest `src` such as `/models/sneakers/<handle>.glb`. */
export function localModelPath(src: string): string {
  return join(resolve("private"), src);
}

function manifestSources(): string[] {
  const raw: unknown = JSON.parse(readFileSync(resolve("src/data/models/manifest.json"), "utf8"));
  const models = typeof raw === "object" && raw !== null && "models" in raw ? raw.models : null;
  if (!Array.isArray(models)) throw new Error("src/data/models/manifest.json: missing `models` array");
  return models.map((model: unknown) => {
    const src = typeof model === "object" && model !== null && "src" in model ? model.src : null;
    if (typeof src !== "string") throw new Error("src/data/models/manifest.json: model without a string `src`");
    return src;
  });
}

/** `true` only when every model listed in the manifest exists on disk. */
export const localModelsAvailable: boolean = manifestSources().every((src) => existsSync(localModelPath(src)));
