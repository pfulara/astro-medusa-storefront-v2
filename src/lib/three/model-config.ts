import type { Product } from "@/lib/store/types";
import { getRemoteModelCache, validateRemoteModelUrl } from "./model-access-server";
import { isRemoteModelSrc } from "./model-files";
import { partsFromGlb, zonesOfParts } from "./model-gltf-json";
import { getModelConfig } from "./model-manifest";
import type { SneakerModelConfig } from "./model-types";
import type { RemoteModel } from "./remote-model-cache";

/**
 * 3D model configuration for a product, regardless of source (stage 16):
 * - local key `/models/sneakers/…` → manifest (stage 07),
 * - `https://…` URL → automatic configuration from the downloaded file
 *   (zones from node names, version from the content hash, poster = thumbnail).
 * The product page and cart validation do not distinguish sources. Server only.
 */

export interface ModelConfigResult {
  model: SneakerModelConfig | null;
  /** Reason the model is missing (for the server log); `null` when the model exists or the product has none. */
  warning: string | null;
}

type ProductModelInput = Pick<Product, "id" | "handle" | "model3dUrl" | "thumbnail">;

/** Pure construction of the configuration for a downloaded remote model. */
export function remoteModelConfig(product: ProductModelInput, remote: RemoteModel): SneakerModelConfig {
  const parts = partsFromGlb(remote.info);
  return {
    src: remote.url,
    version: remote.version,
    productId: product.id,
    productHandle: product.handle,
    sourcePack: "remote",
    bytes: remote.bytes,
    poster: {
      src: product.thumbnail?.url ?? "",
      width: product.thumbnail?.width ?? 0,
      height: product.thumbnail?.height ?? 0,
    },
    appliedRotationYDegrees: 0,
    zones: zonesOfParts(parts),
    parts,
    // Texture colors are unknown; the default palette appends an "Original" marker (`withDefaultPalette`).
    textureColors: {},
  };
}

export async function resolveModelConfig(product: ProductModelInput): Promise<ModelConfigResult> {
  const src = product.model3dUrl;
  if (src === null) return { model: null, warning: null };
  if (!isRemoteModelSrc(src)) return { model: getModelConfig(src), warning: null };

  const url = validateRemoteModelUrl(src);
  if (url === null) {
    return { model: null, warning: `metadata.model_3d must be an https:// URL (http:// only on the BACKEND_URL host) — showing photos only` };
  }
  // The URL in `src` must be identical to the signed one and to the design's `modelSrc` — normalized through URL.
  const result = await getRemoteModelCache().get(url);
  if (!result.ok) return { model: null, warning: `remote 3D model could not be loaded (${result.error}) — showing photos only` };
  return { model: remoteModelConfig({ ...product, model3dUrl: url.toString() }, result.model), warning: null };
}
