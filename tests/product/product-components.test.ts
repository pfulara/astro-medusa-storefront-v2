import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ProductGallery from "@/components/product/ProductGallery.astro";
import ProductInfo from "@/components/product/ProductInfo.astro";
import { describeSelection } from "@/lib/product/purchase";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import type { Product } from "@/lib/store/types";

let container: AstroContainer;
const catalog = createMockCatalogSource();
let urbanRunner: Product;
let careKit: Product;

beforeAll(async () => {
  container = await AstroContainer.create();
  urbanRunner = await catalog.getProductByHandle("urban-runner");
  careKit = await catalog.getProductByHandle("care-kit");
});

const renderInfo = (product: Product, selection: Record<string, string> = {}) =>
  container.renderToString(ProductInfo, { props: { product, selection, idPrefix: "t" } });

/** The radio <input> tag with a given value within an option. */
function radio(html: string, optionId: string, value: string): string {
  const pattern = new RegExp(`<input[^>]*name="option\\.${optionId}"[^>]*value="${value}"[^>]*>`);
  return html.match(pattern)?.[0] ?? "";
}

describe("ProductInfo", () => {
  it("product with variants: option selector, centrally formatted price, required selection", async () => {
    const html = await renderInfo(urbanRunner);
    expect(html).toContain("<h1");
    expect(html).toContain("Urban Runner");
    expect(html).toMatch(/PLN\s429\.00/);
    expect(html).toContain('<legend');
    expect(html).toContain('name="option.opt_color_urban-runner"');
    expect(html).toContain('name="option.opt_size_urban-runner"');
    expect(html).toContain("Select a color to see availability");
    expect(html).toMatch(/data-selected-variant-id[\s>]/);
  });

  it("a size unavailable for the selected color is disabled and described", async () => {
    const html = await renderInfo(urbanRunner, { "opt_color_urban-runner": "Grape / Teal" });
    expect(radio(html, "opt_size_urban-runner", "40")).toContain("disabled");
    expect(radio(html, "opt_size_urban-runner", "41")).not.toContain("disabled");
    expect(html).toContain(", sold out");
    expect(html).toContain("Select a size to see availability");
  });

  it("a complete selection shows availability, SKU and the variant ID", async () => {
    const html = await renderInfo(urbanRunner, { "opt_color_urban-runner": "Grape / Teal", "opt_size_urban-runner": "42" });
    expect(html).toContain("In stock");
    expect(html).toContain("URBANRUNNER-GRAPE-TEAL-42");
    expect(html).toContain('data-selected-variant-id="variant_urban-runner_grape-teal_42"');
  });

  it("a product without selectable variants shows no selector", async () => {
    const html = await renderInfo(careKit);
    expect(html).not.toContain("<fieldset");
    expect(html).toMatch(/PLN\s89\.00/);
    expect(html).toContain("In stock");
    expect(html).toContain('data-selected-variant-id="variant_care-kit_default"');
  });

  it("Add to bag: the server renders a disabled button (JS enables it) and the variant availability state", async () => {
    const html = await renderInfo(careKit);
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-add-to-bag|<button[^>]*data-add-to-bag[^>]*disabled/);
    expect(html).toContain('data-purchasable="true"');
    expect(html).toContain("Enable JavaScript to add items to your bag.");
    expect(html).not.toContain("coming in a later release");
  });

  it("“Customize” next to the color option, only for a product with a model", async () => {
    const html = await renderInfo(urbanRunner);
    // The button is in the Color option fieldset (instead of below “Add to bag”).
    const colorFieldset = html.match(/<fieldset[^>]*data-option-id="opt_color_urban-runner"[\s\S]*?<\/fieldset>/)?.[0] ?? "";
    expect(colorFieldset).toContain("data-customizer-open");
    expect(html.match(/data-customizer-open/g)).toHaveLength(1);
    expect(html).not.toContain("Customize in 3D");
    // Without JS the customizer does not work — the button is revealed by product-media.ts.
    expect(html).toMatch(/<button[^>]*hidden[^>]*data-customizer-open|<button[^>]*data-customizer-open[^>]*hidden/);
    // “Customized” choice next to the colors: hidden (variant-selector.ts reveals it for a custom design), without `data-option-value`.
    const customized = colorFieldset.match(/<div[^>]*data-customized-choice[\s\S]*?<\/div>/)?.[0] ?? "";
    expect(customized).toMatch(/<div[^>]*hidden/);
    expect(customized).toContain("Customized");
    expect(customized).toContain('name="option.opt_color_urban-runner"');
    expect(customized).not.toContain("data-option-value");
    const withoutModel: Product = { ...urbanRunner, model3dUrl: null };
    expect(await renderInfo(withoutModel)).not.toContain("data-customizer-open");
    expect(await renderInfo(withoutModel)).not.toContain("data-customized-choice");
    const notCustomizable: Product = { ...careKit, model3dUrl: "/models/care-kit.glb" };
    expect(await renderInfo(notCustomizable)).not.toContain("data-customizer-open");
  });

  it("customizable product without a color option: “Customize in 3D” button below “Add to bag”", async () => {
    const colorId = "opt_color_urban-runner";
    const noColor: Product = {
      ...urbanRunner,
      options: urbanRunner.options.filter((option) => option.id !== colorId),
      variants: urbanRunner.variants.map((variant) => ({ ...variant, options: variant.options.filter((option) => option.optionId !== colorId) })),
    };
    const html = await renderInfo(noColor);
    expect(html).toContain("Customize in 3D");
    expect(html.match(/data-customizer-open/g)).toHaveLength(1);
  });

  it("data for the client script cannot close the <script> tag", async () => {
    const product: Product = { ...careKit, variants: careKit.variants.map((variant) => ({ ...variant, sku: "</script><b>" })) };
    const html = await renderInfo(product);
    expect(html).not.toContain("</script><b>");
    expect(html).toContain("\\u003c/script>");
  });
});

describe("describeSelection", () => {
  it("a sold-out product takes precedence over a missing selection", () => {
    expect(describeSelection({ status: "incomplete", missing: { optionId: "size", title: "Size" } }, true)).toEqual({
      text: "Sold out",
      tone: "danger",
    });
  });
});

describe("ProductGallery", () => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => errorLog.mockRestore());

  it("shows a placeholder without images", async () => {
    const html = await container.renderToString(ProductGallery, {
      props: { images: [], productTitle: "Care Kit", idPrefix: "g" },
    });
    expect(html).toContain("Care Kit — no image available");
    expect(html).not.toContain("<img");
  });

  it("an image that cannot be fetched falls back to a placeholder instead of a page error", async () => {
    const images = [1, 2].map((index) => ({
      id: `img_${index}`,
      url: `https://images.example.invalid/missing-${index}.jpg`,
      alt: `Shoe, view ${index} of 2`,
      rank: index,
      width: null,
      height: null,
    }));
    const html = await container.renderToString(ProductGallery, {
      props: { images, productTitle: "Shoe", idPrefix: "g" },
    });
    expect(html).toContain("Shoe, view 1 of 2 — image unavailable");
    expect(html).toContain('href="#g-slide-2"');
    expect(html).toContain('aria-label="Show image 2 of 2"');
    expect(errorLog).toHaveBeenCalled();
  });

  it("a local image with dimensions is optimized (srcset webp), with no requests to external hosts", async () => {
    const html = await container.renderToString(ProductGallery, {
      props: { images: urbanRunner.images, productTitle: urbanRunner.title, idPrefix: "g" },
    });
    expect(html).toContain('alt="Urban Runner in Grape / Teal"');
    expect(html).toMatch(/srcset="[^"]*grape-teal[^"]*webp/);
    expect(errorLog).not.toHaveBeenCalled();
  });
});
