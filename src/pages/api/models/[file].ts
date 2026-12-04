import type { APIRoute } from "astro";
import { serveModel } from "@/lib/three/model-access-server";

/**
 * `GET|HEAD /api/models/<file>.glb?e=…&s=…` — the only way to GLB files
 * (stage 13). The server signs the URL when rendering the product page
 * (`ModelViewer.astro`); rules and limits: `src/lib/three/model-access.ts`.
 */

export const prerender = false;

export const ALL: APIRoute = ({ request, params, url }) =>
  serveModel({ method: request.method, file: params["file"], url, headers: request.headers });
