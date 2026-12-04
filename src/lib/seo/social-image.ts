import { getImage } from "astro:assets";
import { imageSourceOptions, type ImageSize } from "@/lib/images";
import { absoluteUrl } from "./core";

/** Open Graph / Twitter / JSON-LD image — absolute URL and (when known) dimensions. */
export interface SocialImage {
  url: string;
  width: number | null;
  height: number | null;
  alt: string | null;
}

export interface SocialImageSource extends ImageSize {
  url: string;
  alt?: string | null;
}

function readDimension(value: unknown): number | null {
  const number = typeof value === "string" ? Number.parseInt(value, 10) : value;
  return typeof number === "number" && Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * The image goes through astro:assets (JPEG — a format supported by all
 * social networks; without upscaling): local images from `src/assets` have no
 * public URL, and remote ones (Medusa / CDN) are served from the store domain.
 * Without `site` there is no absolute URL — the image is omitted. A failure to prepare
 * the image does not disable the page: the image is omitted, the reason goes to the log.
 */
export async function getSocialImage(
  source: SocialImageSource | null,
  site: URL | undefined,
  options: { maxWidth?: number } = {},
): Promise<SocialImage | null> {
  if (!source || !site) return null;
  try {
    const sourceOptions = imageSourceOptions(source.url, source);
    const knownWidth = "width" in sourceOptions ? sourceOptions.width : typeof sourceOptions.src === "object" ? sourceOptions.src.width : null;
    const resize = options.maxWidth && (knownWidth === null || knownWidth > options.maxWidth) ? { width: options.maxWidth } : {};
    const result = await getImage({ ...sourceOptions, ...resize, format: "jpg" });
    const url = absoluteUrl(result.src, site);
    if (!url) return null;
    return {
      url,
      width: readDimension(result.attributes["width"]),
      height: readDimension(result.attributes["height"]),
      alt: source.alt?.trim() || null,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error(`[seo] social image "${source.url}" could not be prepared: ${reason}`);
    return null;
  }
}
