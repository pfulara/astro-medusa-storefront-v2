// @ts-check
import { defineConfig, envField, fontProviders } from "astro/config";
import node from "@astrojs/node";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * In `medusa` mode, product images have Medusa host URLs (File Module, e.g.
 * `http://localhost:9000/static/…`). So that astro:assets can optimize them (webp,
 * srcset, serving via /_image), the BACKEND_URL host goes into `remotePatterns`.
 * The config is read at start / build time (before astro:env), so changing
 * BACKEND_URL in production requires a rebuild; without a match the image is shown
 * unoptimized (nothing breaks). Mode selection is still owned by src/lib/store/config.ts.
 */
const envFile = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};

function backendImagePatterns() {
  const value = (process.env.BACKEND_URL ?? envFile.BACKEND_URL ?? "").trim();
  if (!value) return [];
  try {
    const url = new URL(value);
    return [{ protocol: url.protocol.replace(":", ""), hostname: url.hostname, ...(url.port ? { port: url.port } : {}) }];
  } catch {
    console.warn("[astro.config] BACKEND_URL is not a valid URL — Medusa images will not be optimized");
    return [];
  }
}

/**
 * Public store URL (`site`) — source of absolute SEO URLs: canonical,
 * og:url, og:image, JSON-LD, sitemap.xml (src/lib/seo/core.ts). Read at
 * start / build time, like BACKEND_URL above. Missing or invalid value →
 * `site` is unset and absolute URLs are skipped (safer than a canonical
 * pointing to the wrong domain). Does not affect the store mode.
 */
function siteUrl() {
  const value = (process.env.SITE_URL ?? envFile.SITE_URL ?? "").trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported protocol");
    return url.href;
  } catch {
    console.warn("[astro.config] SITE_URL is not a valid http(s) URL — canonical and Open Graph URLs are disabled");
    return undefined;
  }
}

// Architectural decision (stage 05): Node adapter in standalone mode —
// hosting-neutral (VPS, Docker, any Node hosting).
// `output` stays at the default ("static"): pages with store data declare
// `export const prerender = false` and are rendered on demand, so that the
// mode (mock/medusa) is read from env at runtime, consistently for all
// pages. Pages without store data (style guide, 404) are prerendered.
export default defineConfig({
  site: siteUrl(),
  adapter: node({ mode: "standalone" }),
  // Medusa configuration — exactly two variables (BACKEND_URL and PUBLISHABLE_KEY), plus an independent 3D model secret. Both optional:
  // if either is missing, the mode is `mock`. `context: "server"` + `access: "secret"`
  // guarantees the values are read on the server only and do not end up
  // in the client bundle (PUBLISHABLE_KEY is not an admin secret, but we
  // do not expose it unnecessarily). Mode selection: src/lib/store/config.ts.
  env: {
    schema: {
      BACKEND_URL: envField.string({ context: "server", access: "secret", optional: true }),
      PUBLISHABLE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      // Stage 13: signing secret for 3D model URLs (`/api/models/…`). Does not affect
      // the store mode. If missing → random per-process secret (src/lib/three/model-access-server.ts).
      MODEL_URL_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      // `true` — a browser agent may place an order without the customer's confirmation dialog (src/lib/webmcp/agent-orders.ts).
      WEBMCP_PLACE_ORDER: envField.string({ context: "server", access: "secret", optional: true }),
      // WebMCP origin trial tokens, comma-separated (one per browser vendor). Not confidential — they end up in
      // the page — but read at runtime like the other variables, so one build fits every domain.
      WEBMCP_ORIGIN_TRIAL_TOKENS: envField.string({ context: "server", access: "secret", optional: true }),
    },
  },
  // Mock images (Unsplash) are optimized by astro:assets and served
  // from our own domain (the /_image endpoint on on-demand rendered pages) —
  // the browser does not connect to an external image host.
  image: {
    domains: ["images.unsplash.com"],
    remotePatterns: backendImagePatterns(),
  },
  // Fonts via the built-in Fonts API: files are downloaded at build time and served
  // from our own domain (no requests to external servers at runtime).
  // `latin-ext` is required for Polish diacritics.
  fonts: [
    {
      provider: fontProviders.fontsource(),
      name: "Archivo",
      cssVariable: "--font-archivo",
      weights: ["100 900"],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["ui-sans-serif", "system-ui", "sans-serif"],
    },
  ],
  vite: {
    // Tailwind CSS 4 via the official Vite plugin (not @astrojs/tailwind, which targets Tailwind 3).
    plugins: [tailwindcss()],
  },
});
