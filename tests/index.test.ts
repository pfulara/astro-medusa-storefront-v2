import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import ProductCollectionSection from "@/components/home/ProductCollectionSection.astro";
import Price from "@/components/product/Price.astro";
import ProductCard from "@/components/product/ProductCard.astro";
import Rating from "@/components/product/Rating.astro";
import BaseLayout from "@/layouts/BaseLayout.astro";
import type { Product } from "@/lib/store/types";

/*
 * The full homepage is verified by the build (`npm run build`) — its render
 * fetches and optimizes remote images. Here we test the layout and components
 * without depending on the network.
 */

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

const product: Product = {
  id: "prod_test",
  handle: "test-runner",
  title: "Test Runner",
  subtitle: null,
  description: null,
  thumbnail: null,
  images: [],
  options: [{ id: "opt_color", title: "Color", values: ["Black", "White"] }],
  customVariants: [],
  variants: [
    {
      id: "v1",
      title: "Black / 40",
      sku: null,
      options: [],
      price: { amount: { amount: 42900, currencyCode: "pln" }, originalAmount: null },
      availability: "out_of_stock",
    },
  ],
  categories: [{ id: "pcat_running", name: "Running", handle: "running" }],
  collectionId: null,
  brand: "FORME",
  customizable: true,
  model3dUrl: null,
  customizer: null,
  priceRange: { min: { amount: 42900, currencyCode: "pln" }, max: { amount: 42900, currencyCode: "pln" } },
  seo: { title: null, description: null },
};

describe("BaseLayout", () => {
  it("renders a complete storefront document in English", async () => {
    const html = await container.renderToString(BaseLayout, {
      props: { title: "FORME" },
      slots: { default: "<p>content</p>" },
      partial: false,
    });
    expect(html.toLowerCase()).toMatch(/^<!doctype html>/);
    expect(html).toContain('<html lang="en"');
    expect(html).toContain("<title>FORME</title>");
    expect(html).toContain('href="#content"');
    expect(html).toContain('<main id="content"');
    expect(html).toContain("Orders are placed only when connected to Medusa");
  });
});

describe("Price i Rating", () => {
  it("formats a single price and a range", async () => {
    const single = await container.renderToString(Price, { props: { range: product.priceRange } });
    expect(single).toContain("PLN 429.00");
    const range = await container.renderToString(Price, {
      props: { range: { min: { amount: 38900, currencyCode: "pln" }, max: { amount: 64900, currencyCode: "pln" } } },
    });
    expect(range).toContain("From PLN 389.00");
  });

  it("shows a discount with the original price struck through", async () => {
    const html = await container.renderToString(Price, {
      props: {
        price: { amount: { amount: 39900, currencyCode: "pln" }, originalAmount: { amount: 49900, currencyCode: "pln" } },
      },
    });
    expect(html).toMatch(/<s[^>]*>.*Original price.*PLN 499\.00/s);
  });

  it("the rating has a text equivalent for screen readers", async () => {
    const html = await container.renderToString(Rating, { props: { rating: 4 } });
    expect(html).toContain("Rated 4 out of 5");
  });
});

describe("ProductCard", () => {
  it("links to the product page and shows data from the domain type", async () => {
    const html = await container.renderToString(ProductCard, { props: { product } });
    expect(html).toMatch(/<a href="\/products\/test-runner"/);
    expect(html).toContain("Test Runner");
    expect(html).toContain("Running · 2 colours");
    expect(html).toContain("Sold out");
    expect(html).toContain('aria-label="Test Runner — no image available"');
  });
});

describe("ProductCollectionSection", () => {
  const content = {
    type: "product_collection" as const,
    id: "section_test",
    eyebrow: "JUST LANDED",
    title: "New arrivals",
    description: null,
    collectionId: "pcol_test",
    limit: 4,
    cta: { label: "View all", href: "/collections/test" },
  };

  it("a source error renders the error state instead of products", async () => {
    const html = await container.renderToString(ProductCollectionSection, {
      props: { content, result: { status: "error", error: { code: "backend_unavailable", message: "Backend down." } } },
    });
    // Astro escapes an apostrophe in content as &#39;.
    expect(html).toContain("We couldn&#39;t load “New arrivals”");
    expect(html).toContain("Error code: backend_unavailable");
    expect(html).not.toContain("<ul");
    expect(html).not.toContain("View all");
  });

  it("an empty collection does not render a section", async () => {
    const html = await container.renderToString(ProductCollectionSection, {
      props: { content, result: { status: "ok", data: { collection: { id: "c", handle: "c", title: "C", description: null }, products: [] } } },
    });
    expect(html.trim()).toBe("");
  });
});
