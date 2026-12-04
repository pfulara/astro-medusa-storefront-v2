#!/usr/bin/env node
/**
 * Precompression of 3D models (stage 14): for each `private/models/sneakers/*.glb`
 * writes `<file>.glb.br` (brotli q11) and `<file>.glb.gz` (gzip -9), which the
 * `/api/models/<file>` endpoint sends according to `Accept-Encoding`.
 *
 * Run as `prebuild` and manually (`npm run models:compress`). A variant
 * not older than the source is skipped. The `.br`/`.gz` files are build artifacts
 * (`.gitignore`). No dependencies — only `node:zlib`.
 */
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MODELS_DIR = join(ROOT, "private", "models", "sneakers");

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

/** Extensions must match `VARIANT_EXTENSION` in `src/lib/three/model-access-server.ts`. */
const VARIANTS = [
  {
    ext: ".br",
    compress: (data) =>
      brotli(data, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_GENERIC,
          [constants.BROTLI_PARAM_SIZE_HINT]: data.byteLength,
        },
      }),
  },
  { ext: ".gz", compress: (data) => gz(data, { level: constants.Z_BEST_COMPRESSION }) },
];

async function mtimeOrNull(path) {
  try {
    return (await stat(path)).mtimeMs;
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

const mb = (bytes) => (bytes / 1_000_000).toFixed(2);
const pct = (part, whole) => `${((1 - part / whole) * 100).toFixed(1)}%`;

async function main() {
  // `private/` may be absent (e.g. a clone without the demo models): nothing to compress,
  // and the build must still succeed — products then fall back to the photo gallery.
  if ((await mtimeOrNull(MODELS_DIR)) === null) {
    console.warn(`[models:compress] ${MODELS_DIR} does not exist — skipping`);
    return;
  }
  const files = (await readdir(MODELS_DIR)).filter((name) => name.endsWith(".glb")).sort();
  if (files.length === 0) {
    console.warn(`[models:compress] no .glb files in ${MODELS_DIR}`);
    return;
  }

  const rows = [];
  let written = 0;
  for (const file of files) {
    const source = join(MODELS_DIR, file);
    const sourceMtime = await mtimeOrNull(source);
    const data = await readFile(source);
    const sizes = { raw: data.byteLength };
    for (const variant of VARIANTS) {
      const target = source + variant.ext;
      const targetMtime = await mtimeOrNull(target);
      if (targetMtime !== null && sourceMtime !== null && targetMtime >= sourceMtime) {
        sizes[variant.ext] = (await stat(target)).size;
        continue;
      }
      const compressed = await variant.compress(data);
      await writeFile(target, compressed);
      sizes[variant.ext] = compressed.byteLength;
      written += 1;
    }
    rows.push({ file, ...sizes });
  }

  const total = rows.reduce(
    (sum, row) => ({ raw: sum.raw + row.raw, ".gz": sum[".gz"] + row[".gz"], ".br": sum[".br"] + row[".br"] }),
    { raw: 0, ".gz": 0, ".br": 0 },
  );
  const table = [...rows, { file: "TOTAL", ...total }].map((row) => ({
    model: row.file,
    "raw MB": mb(row.raw),
    "gz MB": mb(row[".gz"]),
    "gz −": pct(row[".gz"], row.raw),
    "br MB": mb(row[".br"]),
    "br −": pct(row[".br"], row.raw),
  }));
  console.log(`[models:compress] ${files.length} models, ${written} variant(s) written, ${files.length * VARIANTS.length - written} up to date`);
  console.table(table);
}

main().catch((error) => {
  console.error("[models:compress] failed:", error);
  process.exitCode = 1;
});
