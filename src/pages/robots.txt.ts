import type { APIRoute } from "astro";
import { buildRobotsTxt } from "@/lib/seo/sitemap";

// `site` is set at build time (SITE_URL) — the file can be static.
export const prerender = true;

/**
 * Cart, checkout and internal pages are NOT blocked here: they have `noindex`, and the robot
 * must be able to fetch the page to see that directive. Only API endpoints are blocked.
 */
export const GET: APIRoute = ({ site }) =>
  new Response(buildRobotsTxt(site), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
