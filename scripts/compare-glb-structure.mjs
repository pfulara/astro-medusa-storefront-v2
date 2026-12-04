#!/usr/bin/env node
/**
 * Structure comparison of two GLB files (stage 14): mesh names, nodes
 * with meshes, materials and the material assigned to each primitive.
 * Used after `gltf-transform simplify`, since the `parts` mapping in the
 * manifest and the customizer depend on the `tripo_part_*` names.
 *
 *   node scripts/compare-glb-structure.mjs <before.glb> <after.glb>
 *
 * Exit code 0 — identical structure; 1 — differences (printed); 2 — error.
 * Triangle count is reported for information only (primitive indices).
 */
import { readFile } from "node:fs/promises";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;

function readGlbJson(buffer, path) {
  if (buffer.byteLength < 20 || buffer.readUInt32LE(0) !== GLB_MAGIC) throw new Error(`${path}: not a GLB file`);
  const length = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(16) !== CHUNK_JSON) throw new Error(`${path}: first chunk is not JSON`);
  return JSON.parse(buffer.subarray(20, 20 + length).toString("utf8"));
}

function triangleCount(json) {
  let total = 0;
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const mode = primitive.mode ?? 4;
      if (mode !== 4) continue;
      const accessor = primitive.indices !== undefined ? json.accessors?.[primitive.indices] : json.accessors?.[primitive.attributes?.POSITION];
      total += Math.floor((accessor?.count ?? 0) / 3);
    }
  }
  return total;
}

/** Structure relevant to the customizer — order matters (indices). */
function structure(json) {
  const materials = (json.materials ?? []).map((material, index) => material.name ?? `#${index}`);
  return {
    meshes: (json.meshes ?? []).map((mesh, index) => mesh.name ?? `#${index}`),
    meshNodes: (json.nodes ?? []).filter((node) => node.mesh !== undefined).map((node) => `${node.name ?? "?"} → mesh ${node.mesh}`),
    materials,
    primitives: (json.meshes ?? []).flatMap((mesh, meshIndex) =>
      (mesh.primitives ?? []).map(
        (primitive, primitiveIndex) =>
          `${mesh.name ?? `#${meshIndex}`}[${primitiveIndex}] → ${primitive.material === undefined ? "(none)" : materials[primitive.material]}`,
      ),
    ),
  };
}

function diffLists(label, before, after) {
  const problems = [];
  if (before.length !== after.length) problems.push(`${label}: count ${before.length} → ${after.length}`);
  const max = Math.max(before.length, after.length);
  for (let index = 0; index < max; index++) {
    if (before[index] !== after[index]) problems.push(`${label}[${index}]: ${before[index] ?? "(missing)"} → ${after[index] ?? "(missing)"}`);
  }
  return problems;
}

async function main() {
  const [beforePath, afterPath] = process.argv.slice(2);
  if (!beforePath || !afterPath) {
    console.error("usage: node scripts/compare-glb-structure.mjs <before.glb> <after.glb>");
    process.exitCode = 2;
    return;
  }
  const [beforeJson, afterJson] = await Promise.all(
    [beforePath, afterPath].map(async (path) => readGlbJson(await readFile(path), path)),
  );
  const before = structure(beforeJson);
  const after = structure(afterJson);
  const problems = Object.keys(before).flatMap((key) => diffLists(key, before[key], after[key]));

  const trisBefore = triangleCount(beforeJson);
  const trisAfter = triangleCount(afterJson);
  console.log(
    `meshes ${after.meshes.length}, materials ${after.materials.length}, primitives ${after.primitives.length}; ` +
      `triangles ${trisBefore} → ${trisAfter} (${((1 - trisAfter / trisBefore) * 100).toFixed(1)}% fewer)`,
  );
  if (problems.length > 0) {
    console.error(`structure differs (${problems.length}):\n  ${problems.join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  console.log("structure identical");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
