import type { APIRoute } from "astro";
import { serveRemoteModel } from "@/lib/three/model-access-server";

/**
 * `GET|HEAD /api/models/remote/<hash>.glb?u=…&e=…&s=…` — models referenced
 * by URL in `metadata.model_3d` (stage 16). The server fetches only URLs
 * that it signed itself and serves them from cache with compression; rules:
 * `src/lib/three/model-access.ts`, `src/lib/three/remote-model-cache.ts`.
 */

export const prerender = false;

export const ALL: APIRoute = ({ request, params, url }) =>
  serveRemoteModel({ method: request.method, file: params["file"], url, headers: request.headers });
