import { LoadingManager, PerspectiveCamera, type WebGLRenderer } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { clampPixelRatio, computeFraming, MAX_POLAR_ANGLE, MIN_POLAR_ANGLE, type Bounds, type Framing } from "./framing";
import { applyZoneAppearances, bindZones, type ZoneBindings } from "./material-updater";
import type { ZoneAppearances } from "./design-schema";
import { createRenderer, createScene, disposeObject, disposeScene, loadModel, type SceneSetup } from "./scene";
import { ViewerError, type ViewerHandle, type ViewerLoadInfo, type ViewerOptions } from "./types";
import { isWebGLAvailable } from "./webgl";

/**
 * GLB model viewer embedded in the given container.
 *
 * On-demand rendering: the scene is static, so a frame is produced only after a
 * change (control movement, resize, DPR change) and during the inertia
 * damping time — no constant loop burdening the GPU and battery.
 *
 * Resource ownership: the viewer creates and releases the renderer, canvas, scene, model,
 * controls and all listeners. The container belongs to the caller.
 */

const KEY_ROTATE_STEP = Math.PI / 24;
const KEY_ZOOM_STEP = 1.15;

/** HTTP status from a Three.js `FileLoader` error (`HttpError` carries `response`); `null` for other errors. */
function httpStatusOf(error: unknown): number | null {
  if (!(error instanceof Error) || !("response" in error)) return null;
  const response = error.response;
  return response instanceof Response ? response.status : null;
}

/** One viewer per element — calling `createViewer` again on the same container is a programmer error. */
const activeContainers = new WeakSet<HTMLElement>();

export function createViewer(container: HTMLElement, options: ViewerOptions): ViewerHandle {
  if (activeContainers.has(container)) throw new Error("A viewer is already mounted in this container");

  let disposed = false;
  let frame = 0;
  let renderer: WebGLRenderer | null = null;
  let setup: SceneSetup | null = null;
  let controls: OrbitControls | null = null;
  let framing: Framing | null = null;
  let bounds: Bounds | null = null;
  let bindings: ZoneBindings | null = null;
  let appearances: ZoneAppearances | null = options.zoneAppearances ?? null;
  const cleanups: Array<() => void> = [];
  const manager = new LoadingManager();
  const camera = new PerspectiveCamera(32, 1, 0.01, 100);

  function requestRender(): void {
    if (disposed || frame !== 0) return;
    frame = requestAnimationFrame(renderFrame);
  }

  function renderFrame(): void {
    frame = 0;
    if (!renderer || !setup) return;
    // `update()` returns true while motion damping continues — then another frame is needed.
    const moving = controls?.update() ?? false;
    renderer.render(setup.scene, camera);
    if (moving) requestRender();
  }

  function applyLimits(next: Framing): void {
    if (!controls) return;
    camera.fov = next.fovDegrees;
    camera.near = next.near;
    camera.far = next.far;
    camera.updateProjectionMatrix();
    controls.minDistance = next.minDistance;
    controls.maxDistance = next.maxDistance;
  }

  function applyFraming(next: Framing): void {
    if (!controls) return;
    framing = next;
    applyLimits(next);
    camera.position.set(...next.position);
    controls.target.set(...next.target);
    controls.update();
    controls.saveState();
  }

  /**
   * A container aspect ratio change alters the distance needed to fit the model.
   * We scale the current distance (preserving the user's angle and zoom) and the reset position.
   */
  function reframe(): void {
    if (!framing || !bounds || !controls) return;
    const next = computeFraming(bounds, camera.aspect, options.camera);
    const ratio = next.distance / framing.distance;
    if (Math.abs(ratio - 1) < 1e-3) return;
    framing = next;
    applyLimits(next);
    camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
    controls.position0.set(...next.position);
    controls.update();
  }

  function resize(): void {
    if (!renderer) return;
    const width = Math.max(1, Math.round(container.clientWidth));
    const height = Math.max(1, Math.round(container.clientHeight));
    renderer.setPixelRatio(clampPixelRatio(window.devicePixelRatio, options.maxPixelRatio));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    reframe();
    requestRender();
  }

  function listen(target: HTMLCanvasElement, type: string, handler: (event: Event) => void): void {
    target.addEventListener(type, handler);
    cleanups.push(() => target.removeEventListener(type, handler));
  }

  /** A DPR change (e.g. moving the window to another monitor) does not always trigger a container resize. */
  function watchPixelRatio(): void {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onChange = () => {
      query.removeEventListener("change", onChange);
      resize();
      if (!disposed) watchPixelRatio();
    };
    query.addEventListener("change", onChange);
    cleanups.push(() => query.removeEventListener("change", onChange));
  }

  function handleKey(event: KeyboardEvent): void {
    if (!controls) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => controls?.rotateLeft(KEY_ROTATE_STEP),
      ArrowRight: () => controls?.rotateLeft(-KEY_ROTATE_STEP),
      ArrowUp: () => controls?.rotateUp(KEY_ROTATE_STEP),
      ArrowDown: () => controls?.rotateUp(-KEY_ROTATE_STEP),
      "+": () => controls?.dollyIn(KEY_ZOOM_STEP),
      "=": () => controls?.dollyIn(KEY_ZOOM_STEP),
      "-": () => controls?.dollyOut(KEY_ZOOM_STEP),
      _: () => controls?.dollyOut(KEY_ZOOM_STEP),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
    requestRender();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    activeContainers.delete(container);
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    manager.abort();
    while (cleanups.length > 0) cleanups.pop()?.();
    controls?.dispose();
    if (setup) disposeScene(setup);
    if (renderer) {
      renderer.dispose();
      // The context-loss listener is already detached, so a forced loss does not report an error.
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
    controls = null;
    setup = null;
    renderer = null;
    framing = null;
    bounds = null;
    bindings = null;
  }

  async function start(): Promise<ViewerLoadInfo> {
    const startedAt = performance.now();
    if (!isWebGLAvailable()) throw new ViewerError("webgl_unavailable", "WebGL is not available in this browser");
    try {
      renderer = createRenderer();
    } catch (error) {
      throw new ViewerError("webgl_unavailable", "Could not create a WebGL renderer", { cause: error });
    }

    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", options.label);
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    container.append(canvas);

    listen(canvas, "webglcontextlost", (event) => {
      // No context restoration: the viewer reports an error and the page falls back to photos.
      event.preventDefault();
      const error = new ViewerError("context_lost", "The WebGL context was lost");
      dispose();
      options.onError?.(error);
    });
    listen(canvas, "keydown", (event) => {
      if (event instanceof KeyboardEvent) handleKey(event);
    });

    setup = createScene(renderer);
    controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = options.reducedMotion !== true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.8;
    controls.minPolarAngle = MIN_POLAR_ANGLE;
    controls.maxPolarAngle = MAX_POLAR_ANGLE;
    const onChange = () => requestRender();
    controls.addEventListener("change", onChange);
    cleanups.push(() => controls?.removeEventListener("change", onChange));

    const observer = new ResizeObserver(() => resize());
    observer.observe(container);
    cleanups.push(() => observer.disconnect());
    watchPixelRatio();
    resize();

    let model;
    try {
      model = await loadModel(options.modelUrl, manager);
    } catch (error) {
      if (disposed) throw error;
      // The signed model URL expired (the `/api/models` endpoint returns 403) — a different message than a failure.
      const code = httpStatusOf(error) === 403 ? "link_expired" : "load_failed";
      throw new ViewerError(code, `Could not load the 3D model "${options.modelUrl}"`, { cause: error });
    }
    if (disposed || !setup) {
      // The viewer was closed during the download — the model does not reach the scene.
      disposeObject(model.root);
      throw new ViewerError("load_failed", "The viewer was disposed while loading");
    }

    // Zone material clones go into the scene together with the model, so `disposeScene` releases them.
    bindings = options.parts ? bindZones(model.root, options.parts) : null;
    if (bindings && appearances) applyZoneAppearances(bindings, appearances);
    setup.scene.add(model.root);
    bounds = model.bounds;
    applyFraming(computeFraming(model.bounds, camera.aspect, options.camera));
    // First frame synchronously: the poster can be hidden only once the model is on the canvas.
    renderFrame();
    return {
      durationMs: Math.round(performance.now() - startedAt),
      meshes: model.meshes,
      triangles: model.triangles,
      missingMeshes: bindings ? [...bindings.missingMeshes] : [],
      unavailableZones: bindings ? [...bindings.unavailableZones] : [],
    };
  }

  activeContainers.add(container);
  const ready = start().then(
    (info) => {
      options.onLoad?.(info);
      return info;
    },
    (error: unknown) => {
      const wasDisposed = disposed;
      dispose();
      // After a deliberate dispose() the promise never settles — the caller is no longer waiting for the result.
      if (wasDisposed) return new Promise<never>(() => {});
      throw error instanceof ViewerError ? error : new ViewerError("load_failed", "The 3D viewer failed to start", { cause: error });
    },
  );

  return {
    ready,
    resetView() {
      if (!controls || !framing) return;
      controls.reset();
      requestRender();
    },
    setZoneAppearances(next) {
      if (disposed) return;
      appearances = next;
      if (!bindings) return;
      applyZoneAppearances(bindings, next);
      requestRender();
    },
    dispose,
  };
}
