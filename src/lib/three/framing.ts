import type { ViewerCameraOptions } from "./types";

/**
 * Pure framing math (no Three.js), so it can be unit
 * tested. The camera is fitted to the model's bounding box rather than to fixed
 * values — models differ in size and orientation (e.g. diagonal).
 */

export type Vec3 = readonly [number, number, number];

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface Framing {
  /** Orbit center (center of the bounding box). */
  target: Vec3;
  position: Vec3;
  distance: number;
  minDistance: number;
  maxDistance: number;
  near: number;
  far: number;
  fovDegrees: number;
}

export const DEFAULT_CAMERA: Required<ViewerCameraOptions> = {
  fovDegrees: 30,
  azimuthDegrees: 205,
  elevationDegrees: 15,
  padding: 1.04,
};

/** Zoom limits relative to the distance fitted to the model. */
export const ZOOM_IN_LIMIT = 0.5;
export const ZOOM_OUT_LIMIT = 1.8;
/** Smallest angle from vertical — no looking straight down (OrbitControls degeneracy). */
export const MIN_POLAR_ANGLE = 0.1;
/** The camera does not go below the horizon (under the ground). */
export const MAX_POLAR_ANGLE = Math.PI / 2;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * Distance from which the model fits the frame at any rotation angle around
 * the Y axis: horizontally it is limited by the bounding box base diagonal (X/Z), vertically by
 * the height seen at the current elevation angle. We add half the
 * diagonal to the distance, because the model points closest to the camera lie nearer than its center
 * (perspective enlarges them). Tighter than the sphere circumscribed on the bounding box, which
 * left too much empty space around the shoe.
 */
export function computeFraming(bounds: Bounds, aspect: number, options: ViewerCameraOptions = {}): Framing {
  const camera = { ...DEFAULT_CAMERA, ...options };
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  if ([sizeX, sizeY, sizeZ].some((value) => !Number.isFinite(value) || value < 0)) throw new RangeError("Invalid model bounds");

  const target: Vec3 = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const radius = Math.max(Math.hypot(sizeX, sizeY, sizeZ) / 2, 1e-3);
  const footprint = Math.max(Math.hypot(sizeX, sizeZ), 1e-3);

  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const elevationAbs = Math.abs(toRadians(camera.elevationDegrees));
  const halfVertical = toRadians(camera.fovDegrees) / 2;
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * safeAspect);
  const halfWidth = footprint / 2;
  const halfHeight = (sizeY * Math.cos(elevationAbs) + footprint * Math.sin(elevationAbs)) / 2;
  const distance =
    (Math.max(halfWidth / Math.tan(halfHorizontal), halfHeight / Math.tan(halfVertical)) + halfWidth) * camera.padding;

  const azimuth = toRadians(camera.azimuthDegrees);
  const elevation = toRadians(camera.elevationDegrees);
  const horizontal = distance * Math.cos(elevation);
  const position: Vec3 = [
    target[0] + horizontal * Math.sin(azimuth),
    target[1] + distance * Math.sin(elevation),
    target[2] + horizontal * Math.cos(azimuth),
  ];

  const maxDistance = distance * ZOOM_OUT_LIMIT;
  return {
    target,
    position,
    distance,
    minDistance: Math.max(distance * ZOOM_IN_LIMIT, radius * 1.05),
    maxDistance,
    near: distance / 100,
    far: (maxDistance + radius) * 4,
    fovDegrees: camera.fovDegrees,
  };
}

/** DPR within reasonable bounds: at least 1, at most `max` (default 2). */
export function clampPixelRatio(devicePixelRatio: number, max = 2): number {
  if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) return 1;
  return Math.min(Math.max(devicePixelRatio, 1), max);
}
