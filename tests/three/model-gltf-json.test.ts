import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getModelManifest } from "@/lib/three/model-manifest";
import { modelFileFromSrc } from "@/lib/three/model-files";
import { parseGlb, partsFromGlb, sanitizeNodeName, zoneForNodeName, zonesOfParts, type GlbInfo } from "@/lib/three/model-gltf-json";
import { localModelsAvailable } from "../local-models";
import { buildGlb, conventionalShoeGlb, glbWithNodes } from "./glb-builder";

function info(bytes: Uint8Array): GlbInfo {
  const result = parseGlb(bytes);
  if (!result.ok) throw new Error(result.error);
  return result.info;
}

describe("parseGlb", () => {
  it("reads the header, nodes and required extensions", () => {
    const bytes = glbWithNodes([{ name: "Upper", mesh: 0 }], { extensionsRequired: ["KHR_draco_mesh_compression"] }, new Uint8Array([1, 2, 3]));
    const parsed = info(bytes);
    expect(parsed.length).toBe(bytes.byteLength);
    expect(parsed.nodes).toEqual([{ name: "Upper", hasMesh: true, children: [] }]);
    expect(parsed.extensionsRequired).toEqual(["KHR_draco_mesh_compression"]);
  });

  it("rejects a truncated file, bad magic, another version and a missing JSON chunk", () => {
    const valid = conventionalShoeGlb();
    expect(parseGlb(valid.slice(0, 10))).toMatchObject({ ok: false, error: expect.stringMatching(/too small/) });
    expect(parseGlb(valid.slice(0, valid.byteLength - 4))).toMatchObject({ ok: false, error: expect.stringMatching(/does not match/) });

    const badMagic = valid.slice();
    badMagic[0] = 0x00;
    expect(parseGlb(badMagic)).toMatchObject({ ok: false, error: expect.stringMatching(/not a GLB/) });

    const version1 = valid.slice();
    new DataView(version1.buffer).setUint32(4, 1, true);
    expect(parseGlb(version1)).toMatchObject({ ok: false, error: expect.stringMatching(/version 1/) });

    const binFirst = valid.slice();
    new DataView(binFirst.buffer).setUint32(16, 0x004e4942, true);
    expect(parseGlb(binFirst)).toMatchObject({ ok: false, error: expect.stringMatching(/not JSON/) });

    const tooLong = valid.slice();
    new DataView(tooLong.buffer).setUint32(12, valid.byteLength, true);
    expect(parseGlb(tooLong)).toMatchObject({ ok: false, error: expect.stringMatching(/exceeds/) });
  });

  it("rejects invalid JSON", () => {
    const bytes = buildGlb({ asset: { version: "2.0" } });
    bytes.fill(0x7b, 20, 24); // "{{{{"
    expect(parseGlb(bytes)).toMatchObject({ ok: false, error: expect.stringMatching(/not valid JSON/) });
    expect(parseGlb(new TextEncoder().encode("not a model at all, just text"))).toMatchObject({ ok: false });
  });

  it.skipIf(!localModelsAvailable)("reads all local models from private/ (real files)", () => {
    for (const model of getModelManifest().models) {
      const file = modelFileFromSrc(model.src);
      const bytes = new Uint8Array(readFileSync(resolve("private/models/sneakers", file ?? "")));
      const parsed = info(bytes);
      expect(parsed.length, model.src).toBe(model.bytes);
      expect(parsed.nodes.length, model.src).toBeGreaterThan(0);
    }
  });
});

describe("zoneForNodeName", () => {
  it.each([
    ["Upper", "upper"],
    ["upper_L", "upper"],
    ["SOLE.001", "sole"],
    ["Outsole", "sole"],
    ["Midsole", "midsole"],
    ["midsole-2", "midsole"],
    ["Laces", "laces"],
    ["Lace_R", "laces"],
    ["Tongue", "tongue"],
    ["Logo", "logo"],
    ["Accents", "accent"],
    ["accent 3", "accent"],
  ])("%s → %s", (name, zone) => {
    expect(zoneForNodeName(name)).toBe(zone);
  });

  it.each(["Uppercase", "Soles2x", "Shoe", "tripo_part_3", "Eyelets", "", "Insole"])("%s → no zone", (name) => {
    expect(zoneForNodeName(name)).toBeNull();
  });
});

describe("partsFromGlb", () => {
  it("builds parts from names (as after loading by GLTFLoader) and zones in a stable order", () => {
    const parts = partsFromGlb(info(conventionalShoeGlb()));
    expect(parts).toEqual([
      { mesh: "Upper", zone: "upper", label: "Upper" },
      { mesh: "Sole001", zone: "sole", label: "Sole.001" },
      { mesh: "Midsole", zone: "midsole", label: "Midsole" },
      { mesh: "Laces_Left", zone: "laces", label: "Laces Left" },
    ]);
    expect(zonesOfParts(parts)).toEqual(["upper", "sole", "midsole", "laces"]);
  });

  it("skips matching descendants of a matching node and duplicate names", () => {
    const parts = partsFromGlb(
      info(
        glbWithNodes([
          { name: "Root", children: [1, 3] },
          { name: "Upper", children: [2] },
          { name: "Upper_Logo", mesh: 0 },
          { name: "Logo", mesh: 1 },
          { name: "Logo", mesh: 2 },
        ]),
      ),
    );
    expect(parts).toEqual([
      { mesh: "Upper", zone: "upper", label: "Upper" },
      { mesh: "Logo", zone: "logo", label: "Logo" },
    ]);
  });

  it("a model without recognized names → no parts (3D preview only)", () => {
    expect(partsFromGlb(info(glbWithNodes([{ name: "tripo_part_0", mesh: 0 }, { mesh: 1 }])))).toEqual([]);
  });

  it("sanitizeNodeName matches PropertyBinding.sanitizeNodeName from Three.js", async () => {
    const { PropertyBinding } = await import("three");
    for (const name of ["Laces Left", "Sole.001", "a[b]:c/d", "Upper\tL"]) {
      expect(sanitizeNodeName(name)).toBe(PropertyBinding.sanitizeNodeName(name));
    }
  });
});
