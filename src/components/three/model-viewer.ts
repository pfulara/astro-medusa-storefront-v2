import type { ZoneAppearances } from "@/lib/three/design-schema";
import type { ModelPart } from "@/lib/three/model-types";
import type { ViewerErrorCode, ViewerHandle, ViewerLoadInfo } from "@/lib/three/types";
import { isWebGLAvailable } from "@/lib/three/webgl";

/**
 * Viewer integration with the DOM (ModelViewer.astro). Three.js and the model are fetched
 * only in `mountModelViewer` via a dynamic `import()` — Vite splits them into a
 * separate chunk, so a page without an open 3D view does not download them.
 *
 * `mount` / `unmount` are idempotent: a second `mount` on the same element does
 * nothing, and `unmount` during loading invalidates the load in progress.
 */

export const FALLBACK_EVENT = "modelviewer:fallback";

type ViewerState = "idle" | "loading" | "ready" | "error";

interface Mounted {
  handle: ViewerHandle | null;
}

/**
 * Viewer extension with zone colors (customizer). Registered by the owner of
 * the design state; on every mount the viewer fetches the current appearance via
 * `getAppearances`, so re-entering the 3D view restores the design.
 */
export interface ModelViewerCustomization {
  parts: readonly ModelPart[];
  getAppearances: () => ZoneAppearances;
  onReady?: (info: ViewerLoadInfo) => void;
  onError?: () => void;
  onUnmount?: () => void;
}

const mounted = new WeakMap<HTMLElement, Mounted>();
const wired = new WeakSet<HTMLElement>();
const customizations = new WeakMap<HTMLElement, ModelViewerCustomization>();

export function customizeModelViewer(root: HTMLElement, customization: ModelViewerCustomization): void {
  customizations.set(root, customization);
}

/** Passes the new zone appearance to the mounted viewer (without reloading the model). */
export function updateModelViewerAppearance(root: HTMLElement): void {
  const customization = customizations.get(root);
  const handle = mounted.get(root)?.handle;
  if (customization && handle) handle.setZoneAppearances(customization.getAppearances());
}

const ERROR_MESSAGES: Record<ViewerErrorCode, string> = {
  webgl_unavailable: "Your browser or device doesn't support 3D graphics (WebGL). You can still browse the photos.",
  load_failed: "We couldn't load the 3D model. Please try again later or browse the photos.",
  link_expired: "This 3D view has expired. Reload the page to load the model again, or browse the photos.",
  context_lost: "The 3D view stopped working on this device. You can still browse the photos.",
};

function setState(root: HTMLElement, state: ViewerState, announcement = ""): void {
  root.dataset["state"] = state;
  root.setAttribute("aria-busy", state === "loading" ? "true" : "false");
  const status = root.querySelector<HTMLElement>("[data-viewer-status]");
  if (status) status.textContent = announcement;
}

function showError(root: HTMLElement, code: ViewerErrorCode): void {
  const text = root.querySelector<HTMLElement>("[data-viewer-error-text]");
  if (text) text.textContent = ERROR_MESSAGES[code];
  // The message is visible in the error panel; the aria-live region announces it once.
  setState(root, "error", ERROR_MESSAGES[code]);
  customizations.get(root)?.onError?.();
}

function errorCode(error: unknown): ViewerErrorCode {
  if (error instanceof Error && "code" in error) {
    const code = error.code;
    if (code === "webgl_unavailable" || code === "load_failed" || code === "link_expired" || code === "context_lost") return code;
  }
  return "load_failed";
}

function logError(root: HTMLElement, error: unknown): void {
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[model-viewer] ${root.dataset["modelSrc"] ?? "model"}: ${message}${cause}`);
}

function wireControls(root: HTMLElement): void {
  if (wired.has(root)) return;
  wired.add(root);
  root.querySelector("[data-viewer-reset]")?.addEventListener("click", () => mounted.get(root)?.handle?.resetView());
  root.querySelector("[data-viewer-fallback]")?.addEventListener("click", () => {
    root.dispatchEvent(new CustomEvent(FALLBACK_EVENT, { bubbles: true }));
  });
}

export async function mountModelViewer(root: HTMLElement): Promise<void> {
  if (mounted.has(root)) return;
  const entry: Mounted = { handle: null };
  mounted.set(root, entry);
  /** Whether this load is still current (no `unmount` in the meantime). */
  const current = () => mounted.get(root) === entry;

  wireControls(root);
  const modelUrl = root.dataset["modelSrc"];
  const stage = root.querySelector<HTMLElement>("[data-viewer-stage]");
  if (!modelUrl || !stage) {
    logError(root, new Error("ModelViewer markup is missing the model source or stage"));
    showError(root, "load_failed");
    return;
  }
  // We detect missing WebGL before downloading the 3D code.
  if (!isWebGLAvailable()) {
    showError(root, "webgl_unavailable");
    return;
  }

  setState(root, "loading", "Loading 3D model");
  try {
    const { createViewer } = await import("@/lib/three/viewer");
    if (!current()) return;
    const customization = customizations.get(root);
    entry.handle = createViewer(stage, {
      modelUrl,
      ...(customization ? { parts: customization.parts, zoneAppearances: customization.getAppearances() } : {}),
      label: root.dataset["modelLabel"] ?? "3D model",
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      onError: (error) => {
        if (!current()) return;
        logError(root, error);
        entry.handle = null;
        showError(root, error.code);
      },
    });
    const info = await entry.handle.ready;
    if (!current()) return;
    setState(root, "ready", "3D model loaded");
    customization?.onReady?.(info);
    if (import.meta.env.DEV) {
      const bytes = Number(root.dataset["modelBytes"]);
      const size = Number.isFinite(bytes) && bytes > 0 ? `, ${(bytes / 1_048_576).toFixed(1)} MB` : "";
      console.info(`[model-viewer] ${modelUrl}: ${info.durationMs} ms${size}, ${info.meshes} meshes, ${info.triangles} triangles`);
    }
  } catch (error) {
    if (!current()) return;
    logError(root, error);
    entry.handle?.dispose();
    entry.handle = null;
    showError(root, errorCode(error));
  }
}

export function unmountModelViewer(root: HTMLElement): void {
  const entry = mounted.get(root);
  if (!entry) return;
  mounted.delete(root);
  entry.handle?.dispose();
  setState(root, "idle");
  customizations.get(root)?.onUnmount?.();
}
