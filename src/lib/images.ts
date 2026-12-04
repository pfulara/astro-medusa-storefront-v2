import type { ImageMetadata } from "astro";

/**
 * Resolving image sources for astro:assets.
 *
 * Architectural decision: product images in mock mode are project files
 * in `src/assets/images/**`, and the data (mocks, eventually Medusa) points to them with a
 * `/images/...` address — a path relative to `src/assets`. Astro optimizes only
 * imported images (ESM); files from `public/` pass through unchanged (no webp / srcset),
 * so local images do not live in `public/`. Remote URLs (Medusa, CDN) are
 * passed through unchanged and must be allowed in `image.domains`.
 */

const LOCAL_IMAGE_PREFIX = "/images/";

const modules = import.meta.glob<{ default: ImageMetadata }>("/src/assets/images/**/*.{png,jpg,jpeg,webp,avif}", {
  eager: true,
});

const localImages: ReadonlyMap<string, ImageMetadata> = new Map(
  Object.entries(modules).map(([path, module]) => [path.slice("/src/assets".length), module.default]),
);

export interface ImageSize {
  width?: number | null;
  height?: number | null;
}

export type ImageSourceOptions =
  | { src: ImageMetadata }
  | { src: string; width: number; height: number }
  | { src: string; inferSize: true };

/** Project file for a `/images/...` address; `null` for remote or unknown addresses. */
export function findLocalImage(url: string): ImageMetadata | null {
  if (!url.startsWith(LOCAL_IMAGE_PREFIX)) return null;
  return localImages.get(url.split(/[?#]/)[0] ?? url) ?? null;
}

/**
 * `src` options + dimensions for `<Image>` / `getImage`. A local asset has dimensions from the import;
 * a remote image uses dimensions from the data, and when missing — read at render time
 * (`inferSize`). An unknown `/images/...` address throws instead of silently serving
 * a nonexistent file — the caller then shows a placeholder.
 */
export function imageSourceOptions(url: string, size: ImageSize = {}): ImageSourceOptions {
  const local = findLocalImage(url);
  if (local) return { src: local };
  if (url.startsWith(LOCAL_IMAGE_PREFIX)) throw new Error(`Local image "${url}" does not exist in src/assets`);
  const { width, height } = size;
  if (width != null && height != null && width > 0 && height > 0) return { src: url, width, height };
  return { src: url, inferSize: true };
}
