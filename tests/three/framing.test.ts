import { describe, expect, it } from "vitest";
import {
  clampPixelRatio,
  computeFraming,
  ZOOM_IN_LIMIT,
  ZOOM_OUT_LIMIT,
  type Bounds,
} from "@/lib/three/framing";

/** Dimensions as in the urban-runner model: 0.98 × 0.74 × 0.46, sole at y = 0. */
const shoe: Bounds = { min: [-0.49, 0, -0.23], max: [0.49, 0.74, 0.23] };

const distanceBetween = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((value, index) => value - (b[index] ?? 0)));

/**
 * Whether all bounding-box corners fit in the frame of a camera looking from `position`
 * at `target` (perspective projection, “up” axis = +Y).
 */
function cornersInView(bounds: Bounds, position: readonly number[], target: readonly number[], fovDegrees: number, aspect: number): boolean {
  const sub = (a: readonly number[], b: readonly number[]) => a.map((value, index) => value - (b[index] ?? 0));
  const normalize = (v: number[]) => {
    const length = Math.hypot(...v);
    return v.map((value) => value / length);
  };
  const cross = (a: number[], b: number[]) => [
    (a[1] ?? 0) * (b[2] ?? 0) - (a[2] ?? 0) * (b[1] ?? 0),
    (a[2] ?? 0) * (b[0] ?? 0) - (a[0] ?? 0) * (b[2] ?? 0),
    (a[0] ?? 0) * (b[1] ?? 0) - (a[1] ?? 0) * (b[0] ?? 0),
  ];
  const dot = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
  const forward = normalize(sub(target, position));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const tanV = Math.tan((fovDegrees * Math.PI) / 360);
  const tanH = tanV * aspect;
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const v = sub([x, y, z], position);
        const depth = dot(v, forward);
        if (depth <= 0) return false;
        if (Math.abs(dot(v, right)) / depth > tanH + 1e-9) return false;
        if (Math.abs(dot(v, up)) / depth > tanV + 1e-9) return false;
      }
  return true;
}

describe("computeFraming", () => {
  it("the pivot is the bounding-box center, the camera is at the framing distance", () => {
    const framing = computeFraming(shoe, 1);
    expect(framing.target).toEqual([0, 0.37, 0]);
    expect(distanceBetween(framing.position, framing.target)).toBeCloseTo(framing.distance, 9);
  });

  it("the model fits the frame at every rotation angle and various container aspect ratios", () => {
    const diagonal: Bounds = { min: [-0.6, 0, -0.26], max: [0.6, 0.81, 0.26] }; // like retro-wave
    for (const bounds of [shoe, diagonal]) {
      for (const aspect of [0.5, 0.8, 1, 1.6, 2.4]) {
        for (let azimuthDegrees = 0; azimuthDegrees < 360; azimuthDegrees += 15) {
          const framing = computeFraming(bounds, aspect, { azimuthDegrees });
          expect(cornersInView(bounds, framing.position, framing.target, framing.fovDegrees, aspect)).toBe(true);
        }
      }
    }
  });

  it("the framing is tight: in a side view the shoe takes up most of the frame width", () => {
    const aspect = 0.8; // 4:5 container on the product page
    const framing = computeFraming(shoe, aspect, { azimuthDegrees: 0, elevationDegrees: 0 });
    const visibleWidth = 2 * framing.distance * Math.tan((framing.fovDegrees * Math.PI) / 360) * aspect;
    expect(0.98 / visibleWidth).toBeGreaterThan(0.6);
  });

  it("a narrower container (portrait) moves the camera back, a very wide one limits the height", () => {
    const portrait = computeFraming(shoe, 0.8).distance;
    const square = computeFraming(shoe, 1).distance;
    expect(portrait).toBeGreaterThan(square);
    expect(computeFraming(shoe, 4).distance).toBe(computeFraming(shoe, 8).distance);
  });

  it("distance scales linearly with model size (fit to the bounding box, not fixed values)", () => {
    const doubled: Bounds = { min: [-0.98, 0, -0.46], max: [0.98, 1.48, 0.46] };
    expect(computeFraming(doubled, 1).distance).toBeCloseTo(computeFraming(shoe, 1).distance * 2, 9);
  });

  it("zoom limits: zooming in does not enter the model, zooming out is limited", () => {
    const framing = computeFraming(shoe, 1);
    const radius = distanceBetween(shoe.max, shoe.min) / 2;
    expect(framing.minDistance).toBeGreaterThan(radius);
    expect(framing.minDistance).toBeGreaterThanOrEqual(framing.distance * ZOOM_IN_LIMIT);
    expect(framing.maxDistance).toBeCloseTo(framing.distance * ZOOM_OUT_LIMIT, 9);
    expect(framing.near).toBeLessThan(framing.minDistance - radius);
    expect(framing.far).toBeGreaterThan(framing.maxDistance + radius);
  });

  it("the camera is above the horizon by default; camera options are respected", () => {
    const framing = computeFraming(shoe, 1);
    expect(framing.position[1]).toBeGreaterThan(framing.target[1]);
    const front = computeFraming(shoe, 1, { azimuthDegrees: 0, elevationDegrees: 0, padding: 1 });
    expect(front.position[0]).toBeCloseTo(0, 9);
    expect(front.position[1]).toBeCloseTo(front.target[1], 9);
    expect(front.position[2]).toBeCloseTo(front.distance, 9);
    expect(front.distance).toBeLessThan(framing.distance);
  });

  it("an invalid aspect ratio does not break the framing, an invalid bounding box is an error", () => {
    expect(computeFraming(shoe, 0).distance).toBe(computeFraming(shoe, 1).distance);
    expect(computeFraming(shoe, Number.NaN).distance).toBe(computeFraming(shoe, 1).distance);
    expect(() => computeFraming({ min: [1, 0, 0], max: [0, 1, 1] }, 1)).toThrow(RangeError);
    expect(() => computeFraming({ min: [0, 0, 0], max: [Number.POSITIVE_INFINITY, 1, 1] }, 1)).toThrow(RangeError);
  });
});

describe("clampPixelRatio", () => {
  it("clamps DPR to the range [1, max]", () => {
    expect(clampPixelRatio(3)).toBe(2);
    expect(clampPixelRatio(1.5)).toBe(1.5);
    expect(clampPixelRatio(0.75)).toBe(1);
    expect(clampPixelRatio(3, 1.5)).toBe(1.5);
    expect(clampPixelRatio(Number.NaN)).toBe(1);
    expect(clampPixelRatio(0)).toBe(1);
  });
});
