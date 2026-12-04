import type { APIRoute } from "astro";
import { buildSitemapXml, sitemapPaths } from "@/lib/seo/sitemap";
import { toStoreError } from "@/lib/store/errors";
import { getCategories, getCollections, getProducts } from "@/lib/store/services/catalog";

// On demand: the content depends on the active mode (mock / Medusa) read from env at runtime.
export const prerender = false;

/**
 * Sitemap from store data. Without `site` (SITE_URL) absolute URLs cannot be
 * given → 404. Data source error → 503 (never an empty / partial map that
 * could remove pages from the index); in `medusa` mode no fallback to mocks.
 */
export const GET: APIRoute = async ({ site }) => {
  if (!site) return new Response("Not found", { status: 404 });
  try {
    const [{ products }, categories, collections] = await Promise.all([getProducts(), getCategories(), getCollections()]);
    const xml = buildSitemapXml(sitemapPaths({ products, categories, collections }), site);
    return new Response(xml, {
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  } catch (error) {
    const storeError = toStoreError(error);
    console.error(`[seo] sitemap failed (${storeError.code}): ${storeError.message}`);
    return new Response("Sitemap temporarily unavailable", { status: 503, headers: { "Retry-After": "300" } });
  }
};
