import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The Draco decoder is served from `public/draco` (no CDN). The files must be
 * identical to the version from the `three` package used by `DRACOLoader` —
 * after updating `three`, copy them again (README, docs/3d-assets.md).
 */
describe("Draco decoder in public/draco", () => {
  it.each(["draco_decoder.wasm", "draco_wasm_wrapper.js"])("%s matches the three package", (file) => {
    const served = readFileSync(`public/draco/${file}`);
    const packaged = readFileSync(`node_modules/three/examples/jsm/libs/draco/gltf/${file}`);
    expect(served.equals(packaged)).toBe(true);
  });
});
