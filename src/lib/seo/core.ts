/**
 * Absolute URLs for SEO (canonical, og:url, og:image, JSON-LD, sitemap).
 *
 * Decision (stage 12): the only source of the origin is `site` from `astro.config.mjs`
 * (set from the `SITE_URL` variable). The request origin is not trustworthy — Astro
 * ignores an untrusted Host header (protection against host header injection)
 * and substitutes `localhost`, so a canonical from `Astro.url.origin` would point to
 * `http://localhost:…` in production. Without `site` absolute URLs are omitted: a missing
 * canonical is safer than a canonical to the wrong domain.
 */
export function absoluteUrl(path: string, site: URL | undefined): string | null {
  if (!site) return null;
  return new URL(path, site).href;
}

/** Recommended maximum meta description length (longer ones are truncated in search results). */
export const META_DESCRIPTION_LIMIT = 160;

/** A single line of text, cut at a word boundary to `limit` characters (with an ellipsis). */
export function summarize(text: string, limit = META_DESCRIPTION_LIMIT): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  const cut = normalized.slice(0, limit - 1);
  const atWord = cut.replace(/\s+\S*$/, "");
  return `${(atWord.length > 0 ? atWord : cut).replace(/[\s,.;:–—-]+$/, "")}…`;
}

/** First non-empty text from the list of candidates (e.g. SEO override → description → subtitle). */
export function firstText(...candidates: readonly (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    const text = candidate?.replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return null;
}

/** List page title with the page number (pages 2+ must have unique titles). */
export function withPageNumber(title: string, page: number): string {
  return page > 1 ? `${title} — Page ${page}` : title;
}

/** Meta tag with a `property` attribute (Open Graph). */
export interface MetaProperty {
  property: string;
  content: string;
}

export type JsonLdValue = string | number | boolean | null | JsonLdValue[] | { [key: string]: JsonLdValue };
export type JsonLd = { [key: string]: JsonLdValue };

/**
 * JSON-LD to embed in `<script type="application/ld+json">`. The content comes
 * from the backend (editable in the dashboard), so `<`, `>` and `&` are written as
 * `\uXXXX` sequences — the text `</script>` in a product description will not close the script.
 */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
