import type { ZoneAppearances } from "./design-schema";
import type { ModelPart, ModelZone } from "./model-types";

/**
 * Public contract of the 3D viewer (stage 08). The viewer receives only the model
 * configuration — not the product object — and does not expose Three.js instances outside:
 * the caller drives it through `ViewerHandle`, and scene state is not the
 * application's domain state.
 */

export interface ViewerCameraOptions {
  /** Vertical field of view in degrees. */
  fovDegrees?: number;
  /** Camera angle around the Y axis relative to the +Z axis (degrees). Default is a side view, slightly from the front. */
  azimuthDegrees?: number;
  /** Camera angle above the horizon (degrees). */
  elevationDegrees?: number;
  /** Framing margin: 1 = the model touches the edge, > 1 = more room. */
  padding?: number;
}

export interface ViewerLoadInfo {
  /** Time from the start of the download to the first rendered frame (ms). */
  durationMs: number;
  meshes: number;
  triangles: number;
  /** Meshes from `parts` missing in the file (empty list without `parts`). */
  missingMeshes: string[];
  /** Zones for which no mesh exists in the file. */
  unavailableZones: ModelZone[];
}

/** `link_expired`: the signed model URL expired (403) — refreshing the page helps. */
export type ViewerErrorCode = "webgl_unavailable" | "load_failed" | "link_expired" | "context_lost";

export class ViewerError extends Error {
  readonly code: ViewerErrorCode;

  constructor(code: ViewerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ViewerError";
    this.code = code;
  }
}

export interface ViewerOptions {
  /** GLB file URL. */
  modelUrl: string;
  /** Accessible canvas name (e.g. "Urban Runner — 3D model"). */
  label: string;
  camera?: ViewerCameraOptions;
  /** Part mapping from the manifest — enables changing zone colors (customizer). */
  parts?: readonly ModelPart[];
  /** Zone appearance applied before the first frame (no flash of the original colors). */
  zoneAppearances?: ZoneAppearances;
  /** Disables rotation inertia (prefers-reduced-motion). */
  reducedMotion?: boolean;
  /** Upper bound for device pixel ratio (performance on high-density screens). */
  maxPixelRatio?: number;
  onLoad?: (info: ViewerLoadInfo) => void;
  /** Error after loading (e.g. WebGL context loss). Loading errors reject `ready`. */
  onError?: (error: ViewerError) => void;
}

export interface ViewerHandle {
  /** Resolves once the model is rendered; rejects with `ViewerError`. Never resolves after an earlier `dispose()`. */
  readonly ready: Promise<ViewerLoadInfo>;
  resetView(): void;
  /** Updates zone colors without reloading the model; before `ready` it stores the state to apply. */
  setZoneAppearances(appearances: ZoneAppearances): void;
  /** Releases all resources; idempotent. */
  dispose(): void;
}
