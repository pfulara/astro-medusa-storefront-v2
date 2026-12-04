import { getCategoryHref, getProductHref } from "@/lib/store/product";
import type { Product, ProductCategory, ProductCollection } from "@/lib/store/types";

/**
 * Sitemap XML (sitemaps.org protocol) — only canonical, indexed pages:
 * home page, Explore, category pages (with at least one product),
 * collections and products. Filter variants, cart and checkout do not reach the sitemap.
 * `lastmod` is omitted: the Store API does not provide a reliable page content change date.
 */

/** Protocol limit for a single file; a larger catalog requires a sitemap index. */
export const SITEMAP_URL_LIMIT = 50_000;

export interface SitemapContent {
  products: readonly Product[];
  categories: readonly ProductCategory[];
  collections: readonly ProductCollection[];
}

export function sitemapPaths(content: SitemapContent): string[] {
  const usedCategoryIds = new Set(content.products.flatMap((product) => product.categories.map((category) => category.id)));
  const paths = [
    "/",
    "/explore",
    ...content.categories.filter((category) => usedCategoryIds.has(category.id)).map(getCategoryHref),
    ...content.collections.map((collection) => `/collections/${encodeURIComponent(collection.handle)}`),
    ...content.products.map(getProductHref),
  ];
  return [...new Set(paths)].slice(0, SITEMAP_URL_LIMIT);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSitemapXml(paths: readonly string[], site: URL): string {
  const urls = paths.map((path) => `  <url><loc>${escapeXml(new URL(path, site).href)}</loc></url>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

export function buildRobotsTxt(site: URL | undefined): string {
  const lines = ["User-agent: *", "Allow: /", "Disallow: /api/"];
  if (site) lines.push("", `Sitemap: ${new URL("/sitemap.xml", site).href}`);
  return `${lines.join("\n")}\n`;
}
