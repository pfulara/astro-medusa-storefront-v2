import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ProductMedia from "@/components/product/ProductMedia.astro";
import CustomizerPanel from "@/components/three/CustomizerPanel.astro";
import ModelViewer from "@/components/three/ModelViewer.astro";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { buildCustomizerConfig } from "@/lib/product/customizer";
import type { Product } from "@/lib/store/types";
import { getModelConfig } from "@/lib/three/model-manifest";

let container: AstroContainer;
let urbanRunner: Product;
let careKit: Product;

beforeAll(async () => {
  container = await AstroContainer.create();
  const catalog = createMockCatalogSource();
  urbanRunner = await catalog.getProductByHandle("urban-runner");
  careKit = await catalog.getProductByHandle("care-kit");
});

const renderMedia = (product: Product, selection: Record<string, string> = {}) => {
  const model = getModelConfig(product.model3dUrl);
  return container.renderToString(ProductMedia, {
    props: {
      images: product.images,
      productTitle: product.title,
      idPrefix: "t",
      model,
      customizer: buildCustomizerConfig(product, model, selection).config,
    },
  });
};

const renderPanel = (product: Product, selection: Record<string, string> = {}) => {
  const config = buildCustomizerConfig(product, getModelConfig(product.model3dUrl), selection).config;
  if (!config) throw new Error("expected a customizer config");
  return container.renderToString(CustomizerPanel, { props: { config, idPrefix: "t" } });
};

describe("ProductMedia", () => {
  it("product with a model: Photos | 3D switch, photos by default, 3D panel hidden", async () => {
    const html = await renderMedia(urbanRunner);
    expect(html).toMatch(/<div[^>]*role="tablist"[^>]*hidden/);
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>\s*Photos/);
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="false"[^>]*>\s*3D view/);
    expect(html).toMatch(/<div[^>]*data-media-panel="3d"[^>]*hidden/);
    // Stage 13: the browser gets a signed endpoint URL, not the logical `src`.
    expect(html).toMatch(/data-model-src="\/api\/models\/urban-runner\.glb\?e=\d+&amp;s=[\w-]{43}"/);
    expect(html).not.toContain('data-model-src="/models/');
    expect(html).toContain("data-gallery");
  });

  it("product without a model: gallery only, without a switch and viewer", async () => {
    const html = await renderMedia(careKit);
    expect(html).toContain("data-gallery");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("data-model-viewer");
  });

  it("a model outside the manifest (not verified by the pipeline) does not enable the 3D view", async () => {
    const html = await renderMedia({ ...urbanRunner, model3dUrl: "/models/sneakers/unknown.glb" });
    expect(html).not.toContain("data-model-viewer");
  });
});

describe("SneakerCustomizer", () => {
  it("customizable product: viewer + JSON configuration in the media, controls in a separate panel", async () => {
    const media = await renderMedia(urbanRunner);
    expect(media).toContain("data-sneaker-customizer");
    expect(media).toContain("data-customizer-config");
    expect(media).toContain('data-controls-id="t-customizer-controls"');
    expect(media).not.toContain("data-customizer-zone");

    const html = await renderPanel(urbanRunner);
    // The panel is hidden until “Customize” is clicked, the heading describes the controls section.
    expect(html).toMatch(/<aside[^>]*id="t-customizer-panel"[^>]*hidden|<aside[^>]*hidden[^>]*id="t-customizer-panel"/);
    expect(html).toMatch(/<section[^>]*data-customizer-controls[^>]*id="t-customizer-controls"[^>]*aria-labelledby="t-customizer-title"/);
    expect(html).toContain("data-customizer-close");
    // Zones from the urban-runner manifest (sole, upper, accent) — without zones the model does not have.
    for (const zone of ["upper", "sole", "accent"]) expect(html).toContain(`data-customizer-zone="${zone}"`);
    expect(html).not.toContain('data-customizer-zone="laces"');
    expect(html).toMatch(/<legend[^>]*>\s*Colorway/);
    expect(html).toContain("data-customizer-reset");
    // Swatches have names for screen readers; without a selected color no colorway is selected.
    expect(html).toContain('<span class="sr-only">Cobalt Blue</span>');
    expect(html).not.toMatch(/<input[^>]*data-customizer-preset[^>]*checked/);
  });

  it("colorway = the selected variant color", async () => {
    const html = await renderPanel(urbanRunner, { "opt_color_urban-runner": "Grape / Teal" });
    expect(html).toMatch(/<input[^>]*value="Grape \/ Teal"[^>]*checked/);
  });

  it("the customizer shows only colors defined for the zone in metadata.customizer", async () => {
    const html = await renderPanel(urbanRunner);
    const sole = html.match(/data-customizer-zone="sole"[\s\S]*?<\/fieldset>/)?.[0] ?? "";
    const expected = urbanRunner.customizer?.zoneColors["sole"]?.map((color) => color.hex) ?? [];
    const rendered = [...sole.matchAll(/data-customizer-swatch[^>]*value="(#[0-9A-F]{6})"|value="(#[0-9A-F]{6})"[^>]*data-customizer-swatch/g)].map((m) => m[1] ?? m[2]);
    expect(expected.length).toBeGreaterThan(0);
    expect(rendered).toEqual(expected);
  });

  it("product with a model but without metadata.customizer: 3D preview only", async () => {
    const html = await renderMedia({ ...urbanRunner, customizer: null, customizable: false });
    expect(html).toContain("data-model-viewer");
    expect(html).not.toContain("data-sneaker-customizer");
  });

  it("non-customizable product with a model: 3D preview only, without a customizer", async () => {
    const html = await renderMedia({ ...urbanRunner, customizable: false });
    expect(html).toContain("data-model-viewer");
    expect(html).not.toContain("data-sneaker-customizer");
  });
});

describe("ModelViewer", () => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => errorLog.mockRestore());

  it("explicit inputs, poster as webp, loading / error states and reset in the markup", async () => {
    const model = getModelConfig("/models/sneakers/urban-runner.glb");
    if (!model) throw new Error("urban-runner model config missing");
    const html = await container.renderToString(ModelViewer, {
      props: { modelSrc: model.src, poster: model.poster, label: "Urban Runner", modelBytes: model.bytes },
    });
    expect(html).toContain('data-model-label="Urban Runner — 3D model"');
    expect(html).toContain('data-state="idle"');
    expect(html).toMatch(/data-viewer-poster[^>]*src="[^"]*thumbnail[^"]*webp/);
    expect(html).toContain("Loading 3D model…");
    expect(html).toContain("data-viewer-fallback");
    expect(html).toContain('aria-label="Reset view"');
    expect(html).toContain('aria-live="polite"');
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("a missing poster does not break rendering — an icon replaces it", async () => {
    const html = await container.renderToString(ModelViewer, {
      props: { modelSrc: "/models/sneakers/x.glb", poster: { src: "/images/missing.png", width: 1, height: 1 }, label: "X" },
    });
    expect(html).not.toMatch(/<img[^>]*data-viewer-poster/);
    expect(html).toContain("data-viewer-poster");
    expect(errorLog).toHaveBeenCalled();
  });
});

describe("lazy loading Three.js", () => {
  const read = (path: string) => new TextDecoder().decode(readFileSync(new URL(`../../${path}`, import.meta.url)));
  const staticThreeImport = /^\s*import\s[^;]*from\s+["'](three|three\/[^"']*|@\/lib\/three\/(viewer|scene))["']/m;

  it("product page scripts do not import Three.js statically — the viewer only via import()", () => {
    for (const path of [
      "src/components/product/product-media.ts",
      "src/components/three/model-viewer.ts",
      "src/components/three/sneaker-customizer.ts",
      "src/lib/three/design-schema.ts",
      "src/lib/three/design-state.ts",
      "src/lib/three/customizer-spec.ts",
    ]) {
      expect(read(path)).not.toMatch(staticThreeImport);
    }
    expect(read("src/components/three/model-viewer.ts")).toContain('await import("@/lib/three/viewer")');
  });
});
