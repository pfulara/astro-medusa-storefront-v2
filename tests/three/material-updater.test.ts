import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import { applyZoneAppearances, bindZones } from "@/lib/three/material-updater";
import type { ModelPart } from "@/lib/three/model-types";

function scene() {
  const root = new Group();
  const shared = new MeshStandardMaterial({ color: 0xff0000 });
  const upper = new Mesh(new BoxGeometry(), shared);
  upper.name = "part_upper";
  const sole = new Mesh(new BoxGeometry(), shared);
  sole.name = "part_sole";
  const unmapped = new Mesh(new BoxGeometry(), shared);
  unmapped.name = "decor";
  root.add(upper, sole, unmapped);
  return { root, shared, upper, sole, unmapped };
}

const parts: ModelPart[] = [
  { mesh: "part_upper", zone: "upper", label: "Upper" },
  { mesh: "part_sole", zone: "sole", label: "Sole" },
];

const standard = (material: unknown): MeshStandardMaterial => {
  if (!(material instanceof MeshStandardMaterial)) throw new Error("expected a standard material");
  return material;
};

describe("bindZones", () => {
  it("each zone mesh gets its own material clone; unmapped meshes are left untouched", () => {
    const { root, shared, upper, sole, unmapped } = scene();
    const bindings = bindZones(root, parts);
    expect(upper.material).not.toBe(shared);
    expect(sole.material).not.toBe(shared);
    expect(upper.material).not.toBe(sole.material);
    expect(unmapped.material).toBe(shared);
    expect(standard(upper.material).customProgramCacheKey()).toBe("forme-zone-tint-v1");
    expect(bindings.missingMeshes).toEqual([]);
    expect(bindings.unavailableZones).toEqual([]);
  });

  it("missing meshes and zones without meshes are reported", () => {
    const { root } = scene();
    const bindings = bindZones(root, [...parts, { mesh: "part_laces", zone: "laces", label: "Laces" }]);
    expect(bindings.missingMeshes).toEqual(["part_laces"]);
    expect(bindings.unavailableZones).toEqual(["laces"]);
  });

  it("a color change affects only the materials of the given zone; `original` disables tinting", () => {
    const { root } = scene();
    const bindings = bindZones(root, parts);
    applyZoneAppearances(bindings, { upper: { color: "#2E58C9", original: false }, sole: { color: "#1B1B1D", original: true } });
    const [upper] = bindings.zones.get("upper") ?? [];
    const [sole] = bindings.zones.get("sole") ?? [];
    expect(upper?.uniforms.uTintAmount.value).toBe(1);
    expect(upper?.uniforms.uTint.value.getHexString()).toBe("2e58c9");
    expect(sole?.uniforms.uTintAmount.value).toBe(0);

    applyZoneAppearances(bindings, {});
    expect(upper?.uniforms.uTintAmount.value).toBe(0);
  });

  it("the original material is disposed after cloning (no GPU program leak)", () => {
    const { root, shared } = scene();
    const dispose = vi.spyOn(shared, "dispose");
    bindZones(root, parts);
    expect(dispose).toHaveBeenCalled();
  });
});
