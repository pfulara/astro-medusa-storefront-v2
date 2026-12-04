/**
 * Building minimal GLB files in tests (without Three.js): header, JSON chunk
 * and an optional BIN chunk. Geometry is not needed — the server reads only JSON.
 */

export interface TestNode {
  name?: string;
  mesh?: number;
  children?: number[];
}

export function buildGlb(json: Record<string, unknown>, bin: Uint8Array = new Uint8Array(0)): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  let jsonBytes = encoder.encode(JSON.stringify(json));
  // JSON chunk padded to 4 bytes with spaces (glTF specification).
  const jsonPadded = Math.ceil(jsonBytes.byteLength / 4) * 4;
  if (jsonPadded !== jsonBytes.byteLength) {
    const padded = new Uint8Array(jsonPadded).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }
  const binPadded = Math.ceil(bin.byteLength / 4) * 4;
  const total = 12 + 8 + jsonBytes.byteLength + (bin.byteLength > 0 ? 8 + binPadded : 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  if (bin.byteLength > 0) {
    const offset = 20 + jsonBytes.byteLength;
    view.setUint32(offset, binPadded, true);
    view.setUint32(offset + 4, 0x004e4942, true);
    out.set(bin, offset + 8);
  }
  return out;
}

/** GLB with the given nodes (scene with node 0 as the root, if it exists). */
export function glbWithNodes(nodes: TestNode[], extra: Record<string, unknown> = {}, bin?: Uint8Array): Uint8Array<ArrayBuffer> {
  return buildGlb({ asset: { version: "2.0" }, scenes: [{ nodes: nodes.length > 0 ? [0] : [] }], scene: 0, nodes, ...extra }, bin);
}

/** A typical shoe model following the part naming convention (Upper, Sole, Midsole, Laces, …). */
export function conventionalShoeGlb(bin?: Uint8Array): Uint8Array<ArrayBuffer> {
  return glbWithNodes(
    [
      { name: "Shoe", children: [1, 2, 3, 4, 5] },
      { name: "Upper", mesh: 0 },
      { name: "Sole.001", mesh: 1 },
      { name: "Midsole", mesh: 2 },
      { name: "Laces Left", mesh: 3 },
      { name: "Eyelets", mesh: 4 },
    ],
    {},
    bin,
  );
}
