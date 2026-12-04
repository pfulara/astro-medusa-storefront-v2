/**
 * WebGL detection without importing Three.js — allows showing the photo fallback
 * before the browser downloads several hundred kB of 3D code.
 */
export function isWebGLAvailable(doc: Document = document): boolean {
  try {
    const canvas = doc.createElement("canvas");
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!context) return false;
    // Release the test context right away — browsers limit the number of active contexts.
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    // Some browsers throw when WebGL is blocked (policies, sandbox) instead of returning null.
    return false;
  }
}
