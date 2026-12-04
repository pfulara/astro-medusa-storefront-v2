# 3D assets: conventions, contract and quality control

Specification from stage 07. Describes how to deliver, document and verify shoe models before they reach the viewer (stage 08) and the customizer (stage 09).

## 1. File conventions

```text
private/models/sneakers/<product-handle>.glb         # model (outside public/; the viewer fetches it through the signed URL /api/models/…)
src/assets/images/products/<product-handle>/
├── <color>.png                                      # color variant image (e.g. grape-teal.png)
└── thumbnail.png                                    # model poster / fallback, 512 × 512
src/data/models/manifest.json                        # model configuration (contract: src/lib/three/model-types.ts)
```

- **Names:** `kebab-case`. The model file name is the product handle, and the image name is the color name (`"Grape / Teal"` → `grape-teal`).
- **Linking to a product:** a product points to its model with the `metadata.model_3d` field (an identifier, e.g. `/models/sneakers/urban-runner.glb`). The same identifier is the key in the manifest (`src`). The catalog does not depend on 3D code, and in Medusa it is enough to set the same field.
- **Identifier vs. file (stage 13):** `src` has the format `/models/sneakers/<handle>.glb` (optionally `<handle>.v<n>.glb`; validated in `model-types.ts`). The file lives at `private/models/sneakers/<handle>.glb`. The browser never receives `src` as an address, only a signed link to the `/api/models/<handle>.glb` endpoint ([technical-guide.md](technical-guide.md), section "Access to model files").
- **Versioning (rule since stage 14):** a new name (`<handle>.v2.glb`) and a higher `version` field in the manifest **only when the part contract changes**: different meshes, names, zone assignment or UVs. In the same commit the product starts pointing to the new file. Changing `src`/`version` changes the `designId`, so designs saved in carts stop passing validation (`design-schema.ts`), and products in Medusa have to be repointed to the new `metadata.model_3d`. An optimization that preserves meshes, zones and UVs (e.g. geometry simplification, recompression) replaces the file under the same `src` and updates only `bytes`. This is cache-safe since stage 13: `Cache-Control: private` (max 1 h), and the `ETag` includes `bytes`.
- **Images** live in `src/assets`, not in `public/`, because `astro:assets` optimizes only imported images. The data refers to them with the `/images/...` path, which `src/lib/images.ts` turns into an asset.

## 2. Model contract

Types and validation: [`src/lib/three/model-types.ts`](../src/lib/three/model-types.ts). Configuration access: `resolveModelConfig(product)` in [`src/lib/three/model-config.ts`](../src/lib/three/model-config.ts) — the manifest (`getModelConfig`, [`model-manifest.ts`](../src/lib/three/model-manifest.ts)) for local keys, automatic configuration for remote URLs (section 9). It returns `model: null` when the product has no model or the model cannot be used. The contract is plain data, without Three.js.

| Field | Meaning |
|---|---|
| `src`, `version`, `bytes` | The GLB file, the asset version and its size (a test compares it with the file) |
| `productId`, `productHandle`, `sourcePack` | The FORME product and the source pack (provenance) |
| `poster` | Image fallback and viewer poster (`src`, `width`, `height`) |
| `appliedRotationYDegrees` | Rotation around Y **already baked** into the file's `ROOT` node. Informational field, the viewer does not apply it |
| `zones` | Logical customizable zones: `upper`, `sole`, `midsole`, `laces`, `tongue`, `logo`, `accent` |
| `parts` | Mesh → zone mapping (+ description). Defined per model, because mesh names (`tripo_part_N`) mean nothing |
| `textureColors` | Color baked into the textures for each zone (the colorway the model was created from). A zone in this color shows the original texture |

The manifest contains only the technical data of the asset. Colorways and allowed zone colors are product sales data (`metadata.customizer`, described in [technical-guide.md](technical-guide.md), section "Customizer") — they are changed in Medusa without changing the manifest.

Validation rejects: an unknown zone, a part assigned to a zone outside the list, a zone without parts, a mesh mapped twice, a missing texture color for any zone, a color not in `#RRGGBB` format and a file other than `.glb`.

## 3. Quality control

### Automatic (`npm test`, [`tests/three/model-assets.test.ts`](../tests/three/model-assets.test.ts))

A custom GLB inspector ([`tests/three/glb-inspect.ts`](../tests/three/glb-inspect.ts)) reads the file's JSON and texture headers, with no dependencies. For each model it checks:

- a valid GLB 2.0 container; size matching the manifest and the budget;
- mesh names in the file = the `parts` mapping (no missing and no unassigned meshes), and each part has its own material;
- no cameras, lights, animations or skins;
- geometry and texture budget, and required extensions from the allowed list;
- sole at y = 0 and model centered in X/Z (tolerance 0.01), i.e. a convenient pivot for rotation;
- the poster exists in the assets and has the declared dimensions;
- consistency with the catalog: the product exists and points to this model, its `metadata.customizer` matches the model's zones, colorways cover all of its colors, and every product with `model_3d` has a configuration.

**Budget** (changing it requires a decision and an update of this document):

| Parameter | Limit |
|---|---|
| File size | ≤ 5 MB |
| Triangles | ≤ 250,000 |
| Textures | ≤ 1024 px |
| Required extensions | `EXT_meshopt_compression`, `EXT_texture_webp`, `KHR_mesh_quantization` |

### Khronos validator (manually for a new model)

```bash
npx -y @gltf-transform/cli@4.5.1 validate private/models/sneakers/<handle>.glb
npx -y @gltf-transform/cli@4.5.1 inspect  private/models/sneakers/<handle>.glb
```

Result from stage 07 (all 12 models):
- **0 errors.**
- Warnings: only `MESH_PRIMITIVE_GENERATED_TANGENT_SPACE`, one per material with a normal map (3–9 per model). The files contain no tangents, so Three.js computes them in the shader. This is acceptable.
- Info `UNSUPPORTED_EXTENSION: EXT_meshopt_compression`: the validator does not decode meshopt, so **the geometry inside the compressed buffers was not checked by it**. Stage 08 verifies it visually.

### Visually (stage 08, in the viewer)

Check from December 1, 2026: all 12 models rendered in the viewer (Chrome, macOS, DPR 2).

- [x] **Orientation:** in all 12 models (including `retro-wave` and `form-low`) the shoe lies along the X axis, with the toe pointing toward −X. The bounding box computed from vertices confirms that the −135° rotations are already baked into the files and give an axis-aligned pose, not a diagonal one. The default camera (azimuth 205°, elevation 15°) shows the shoe from the side, in a front 3/4 view, toe to the right.
- [x] **Geometry:** no holes, flipped normals or meshopt compression artifacts are visible in the default framing or after rotation.
- [x] **Materials:** they look correct under `RoomEnvironment` lighting with Neutral tone mapping.
- [x] **Pure zone color (stage 09):** the luminance tint in the shader gives clean colors while preserving seams and texture. Checked visually on `urban-runner` (upper, sole, accent) and `pace-pro` (upper, sole, laces, accent).
- [ ] **Smoothness on a physical mobile device:** not measured, because no device was available. On desktop, loading and the first frame take 0.1–0.2 s from cache and about 0.5–1.0 s with 12 models loaded in parallel (dev). The decision to simplify `velocity-knit` requires a measurement on a phone.

## 4. Model metrics (stage 07)

All files: glTF 2.0, generator glTF-Transform 4.5.1, meshopt compression + quantization, WebP/JPEG textures (color, metallic-roughness, normal per material), 0 cameras, lights and animations. Dimensions: length about 0.98 scene units (the viewer fits the camera to the bounding box), sole at y = 0.

| Model | MB | Triangles | Parts | Zones | Textures | Texture MB | Max px | Bounding box X × Y × Z | Rotation Y |
|---|---|---|---|---|---|---|---|---|---|
| urban-runner | 2.0 | 149 996 | 6 | sole, upper, accent | 18 | 0.92 | 1024 | 0.98 × 0.74 × 0.46 | 180 |
| cloud-pace | 2.0 | 149 993 | 3 | upper, accent, sole | 9 | 0.92 | 1024 | 0.98 × 0.48 × 0.33 | 0 |
| court-classic | 2.3 | 149 994 | 7 | sole, laces, upper, accent | 21 | 1.15 | 1024 | 0.98 × 0.62 × 0.43 | 180 |
| terra-trail | 3.6 | 169 598 | 4 | upper, sole, accent | 12 | 1.44 | 1024 | 0.98 × 0.63 × 0.38 | 0 |
| studio-01 | 2.0 | 149 998 | 6 | upper, sole, accent | 18 | 0.86 | 1024 | 0.98 × 0.71 × 0.56 | 0 |
| velocity-knit | 4.8 | 246 163 | 5 | upper, sole, accent | 15 | 1.70 | 1024 | 0.98 × 0.48 × 0.38 | 0 |
| retro-wave | 2.3 | 149 995 | 6 | sole, upper, laces, accent | 18 | 1.07 | 1024 | 1.34 × 0.81 × 1.34* | −135 |
| form-low | 2.0 | 149 995 | 4 | upper, sole, accent | 12 | 0.86 | 1024 | 1.29 × 0.46 × 1.29* | −135 |
| night-shift | 2.0 | 149 996 | 5 | upper, sole | 15 | 0.89 | 1024 | 0.98 × 0.53 × 0.39 | 180 |
| summit-ridge | 3.1 | 153 843 | 8 | upper, sole, accent | 24 | 1.19 | 1024 | 0.98 × 0.73 × 0.45 | 180 |
| daybreak | 2.3 | 149 996 | 6 | sole, upper, accent | 18 | 1.16 | 1024 | 0.98 × 0.46 × 0.39 | 0 |
| pace-pro | 1.9 | 149 995 | 9 | sole, upper, laces, accent | 27 | 0.73 | 1024 | 0.98 × 0.80 × 0.46 | 180 |

\* The bounding box is computed from the corners of the accessory boxes; for a rotation other than a multiple of 90° it is overestimated. Bounding box from vertices, computed in the viewer in stage 08: `retro-wave` 1.20 × 0.81 × 0.51, `form-low` 1.16 × 0.46 × 0.46.

Total: 29 MB of models. A model loads only on demand (stage 08), so this size does not weigh on catalog pages.

## 5. Optimization

The files are already optimized with glTF-Transform: meshopt, vertex quantization, WebP textures of up to 1024 px. **Decision from stage 07:** we do not simplify geometry before measuring in the viewer. Simplification (e.g. `gltf-transform simplify`) could introduce artifacts that cannot be judged without a renderer. Candidates for simplification after measurement: `velocity-knit` (246k triangles, 4.8 MB) and `terra-trail` (3.6 MB).

### 5.1. Meshopt instead of Draco (stage 14)

The files use `EXT_meshopt_compression` and `KHR_mesh_quantization`, and the viewer loads `MeshoptDecoder`. We deliberately do not use Draco:

- meshopt gives a comparable or better geometry compression ratio and decodes faster,
- Draco would require an additional WASM decoder and reprocessing all models, and the files would not shrink noticeably (about 43% of the size is WebP textures),
- meshopt is designed for additional general-purpose compression (brotli/gzip), which stage 14 adds.

Since stage 16 the viewer also supports Draco, for remote models exported from Blender (section 9). Local models stay on meshopt.

KTX2/Basis is not used either: it requires a transcoder, and the files usually grow. The gain concerns GPU memory, not transfer.

### 5.2. Transfer compression (stage 14)

`scripts/compress-models.mjs` (the `prebuild` step, manually `npm run models:compress`) writes `.glb.br` (brotli q11) and `.glb.gz` (gzip -9) variants next to each GLB. A variant no older than the source is skipped. The files are build artifacts (`.gitignore`). The `/api/models/<file>` endpoint picks a variant based on `Accept-Encoding` ([technical-guide.md](technical-guide.md), section "Access to model files"). A variant older than the GLB is ignored, so replacing a model without recompressing will not serve the old version.

Sizes (MB, output of `npm run models:compress`, 2026-12-03):

| Model | raw | gzip | −% | brotli | −% |
|---|---|---|---|---|---|
| cloud-pace | 2.03 | 1.78 | 12.4 | 1.71 | 15.7 |
| court-classic | 2.34 | 2.06 | 11.8 | 1.98 | 15.3 |
| daybreak | 2.32 | 2.05 | 11.6 | 1.98 | 14.8 |
| form-low | 1.98 | 1.73 | 12.6 | 1.66 | 16.1 |
| night-shift | 1.99 | 1.74 | 12.8 | 1.67 | 16.3 |
| pace-pro | 1.86 | 1.60 | 13.8 | 1.53 | 17.7 |
| retro-wave | 2.28 | 2.02 | 11.3 | 1.93 | 15.1 |
| studio-01 | 2.01 | 1.76 | 12.6 | 1.68 | 16.4 |
| summit-ridge | 3.13 | 2.73 | 13.0 | 2.62 | 16.5 |
| terra-trail | 3.59 | 3.13 | 12.8 | 3.02 | 15.7 |
| urban-runner | 2.04 | 1.79 | 12.3 | 1.71 | 15.9 |
| velocity-knit | 4.75 | 4.08 | 14.1 | 3.95 | 17.0 |
| **Total** | **30.32** | **26.47** | **12.7** | **25.44** | **16.1** |

The gain comes mainly from meshopt geometry. WebP textures barely compress. The first compression of all models takes about 30 s (brotli q11); later builds skip up-to-date variants.

### 5.3. Geometry simplification — postponed (stage 14, part B)

The stage 14 plan called for `gltf-transform simplify` on `velocity-knit`, `terra-trail` and `summit-ridge` (goal: velocity-knit −30%, below 3 MB). Part B **was not carried out**: running `@gltf-transform/cli@4.5.1` through `npx` was not available in the agent environment, and the project owner decided to close the stage with part A. The model files and the manifest are unchanged.

Prepared for later:

- procedure: `npx -y @gltf-transform/cli@4.5.1 simplify <in> <out> --ratio 0.5 --error 0.001`, then `meshopt` and `validate`; tune the parameters per model,
- structure check: `node scripts/compare-glb-structure.mjs <before.glb> <after.glb>` — mesh, node and material names and the material-to-primitive assignment must be identical (exit code 1 on a difference); the script also reports the drop in triangle count,
- visual review against the checklist from section 3 (silhouette, seams, sole, artifacts up close, zone coloring in the customizer), measuring `durationMs` in the viewer before and after,
- a model with visible artifacts or a gain below 15% stays unchanged,
- versioning per the rule from section 1: the same `src`/`version`, new `bytes`, and after replacement `npm run models:compress`.

## 6. Viewer requirements (stage 08, done — described in [technical-guide.md](technical-guide.md), section "3D viewer")

- `GLTFLoader` with `MeshoptDecoder` (`three/examples/jsm/libs/meshopt_decoder.module.js`), because without it the files will not load.
- WebP textures are supported by all supported browsers.
- Do not apply `appliedRotationYDegrees` a second time.
- Fit the camera to the bounding box (`Box3`), not to fixed values.
- Fallback: the `poster` from the manifest, and the product images in the gallery.

## 7. Provenance and license

- **Provenance:** the models were generated by AI in Tripo (mesh names `tripo_part_*`) and processed with glTF-Transform 4.5.1. They were delivered by the project owner as packs from an earlier "Kix" catalog, and the assignment to FORME products is described by the `sourcePack` field. The images come from the same packs.
- **License: unconfirmed** (`license.status = "unconfirmed"` in the manifest). The assets are intended for demonstration only. Before public or commercial use, the terms of the Tripo plan must be confirmed. The free plan usually requires attribution (CC BY 4.0).

## 8. Known risks

1. **Color baked into textures — resolved in stage 09.** Every material has a `baseColorTexture` with the shoe color (and a `baseColorFactor`), so `material.color` alone would give muddy colors. `src/lib/three/material-updater.ts` clones each part's material and in the shader replaces the texture sample with its luminance normalized by the texture's average brightness (16×16 thumbnail), multiplied by the zone color. A zone in the `textureColors` color shows the original texture. Limitation: baked multicolor prints lose their hue (only their brightness remains).
2. **Limited zones:** `night-shift` has only `upper` and `sole`, so the "Black / Crimson" preset cannot render the red accent. In several models the `accent` zone is the outsole (see `label` in `parts`).
3. **Diagonal orientation** in `retro-wave` and `form-low` (to be verified visually).
4. **Repository size:** about 60 MB of binaries in git history. For further model versions, consider Git LFS.

## 9. Remote models — custom models in plain Medusa (stage 16)

A product in Medusa can point to a model by URL: `metadata.model_3d = "https://…/model.glb"`. The file does not go into the repository or the manifest — the Astro server fetches it, checks it, compresses it and serves it through the signed link `/api/models/remote/…` ([technical-guide.md](technical-guide.md), section "Remote models").

### File hosting

- Any public `https://` address (S3, Supabase Storage, R2, CDN). A URL with a token in the query (e.g. a signed bucket URL) works while the token is valid — a public object is better.
- `http://` only on the host from `BACKEND_URL` (e.g. a local Medusa and a file in `backend/apps/backend/static/`). The Medusa admin does not accept GLB in Media — you upload the file outside the admin.
- No redirects to addresses other than the allowed ones (e.g. http to a foreign host) — the server rejects them.

### File requirements

| Requirement | Value |
|---|---|
| Format | GLB (glTF 2.0, binary container); `.gltf` with separate files is not supported |
| Size | ≤ 64 MB (recommended < 10 MB — see the budget in section 4) |
| Geometry | plain, `EXT_meshopt_compression` / `KHR_mesh_quantization` or `KHR_draco_mesh_compression` |
| Textures | PNG / JPEG / WebP / AVIF; KTX2 / Basis (`KHR_texture_basisu`) not supported — the model will be rejected |
| Download time | ≤ 20 s from the Astro server |

### Mesh naming convention (customizer)

The customizer turns on automatically when nodes (objects) in the file have the zone names below:

| Zone | Node names (case-insensitive) |
|---|---|
| `upper` | `Upper` |
| `sole` | `Sole`, `Outsole` |
| `midsole` | `Midsole` |
| `laces` | `Laces`, `Lace` |
| `tongue` | `Tongue` |
| `logo` | `Logo` |
| `accent` | `Accent`, `Accents` |

- The full name or a prefix followed by a non-letter separator matches: `Upper_L`, `Sole.001`, `Laces Left`, `accent-2`. `Uppercase` and `Insole` do not match.
- A node matching a zone covers its whole subtree; a matching descendant of a matching node is skipped. For repeated names, the first node wins.
- In Blender these are **object** names (exported as glTF nodes), not material names.
- A file without matching names works as a 3D preview without the customizer (e.g. models from generators with `tripo_part_N` names). Full control over the mapping is provided by a local model with a manifest entry.

### Colors and versions

- A zone color multiplies the texture luminance — it works without knowing the texture colors. The first palette color is "Original" (untinted texture).
- Without `metadata.customizer` the default palette applies (`src/config/customizer-defaults.ts`); a custom `metadata.customizer` ([technical-guide.md](technical-guide.md), section "Customizer") must provide colors for every recognized zone.
- The model version is a number derived from a content hash: **replacing the file under the same address invalidates designs in carts** (intended — an old design does not fit the new model). The server detects the replacement on revalidation (at most every 10 min).
- The viewer poster is the product thumbnail from Medusa.
