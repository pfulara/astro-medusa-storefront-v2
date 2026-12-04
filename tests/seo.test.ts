import { describe, expect, it } from "vitest";
import { parseCatalogUrl } from "@/lib/catalog/url-state";
import { getCatalogSeo } from "@/lib/seo/catalog";
import { absoluteUrl, firstText, META_DESCRIPTION_LIMIT, serializeJsonLd, summarize, withPageNumber } from "@/lib/seo/core";
import {
  getProductAvailability,
  getProductDescription,
  getProductTitle,
  productJsonLd,
  productOpenGraphMeta,
} from "@/lib/seo/product";
import { buildRobotsTxt, buildSitemapXml, sitemapPaths } from "@/lib/seo/sitemap";
import { breadcrumbJsonLd, collectionPageJsonLd, organizationJsonLd, websiteJsonLd } from "@/lib/seo/structured-data";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import type { Availability, Product } from "@/lib/store/types";

describe("absoluteUrl — SEO URLs only from the `site` config", () => {
  it("without `site` returns null (we do not guess the origin from the request)", () => {
    expect(absoluteUrl("/products/urban-runner", undefined)).toBeNull();
  });

  it("with `site` builds an absolute URL from the path and query", () => {
    const site = new URL("https://shop.example.com");
    expect(absoluteUrl("/products/urban-runner", site)).toBe("https://shop.example.com/products/urban-runner");
    expect(absoluteUrl("/explore?category=running", site)).toBe("https://shop.example.com/explore?category=running");
  });

  it("an absolute path does not inherit the subdirectory from `site`", () => {
    expect(absoluteUrl("/", new URL("https://shop.example.com/store/"))).toBe("https://shop.example.com/");
  });
});

describe("summarize / firstText / withPageNumber", () => {
  it("truncates the description at a word boundary to the limit with an ellipsis", () => {
    const text = `${"Lightweight foam keeps every step springy ".repeat(6)}end`;
    const result = summarize(text);
    expect(result.length).toBeLessThanOrEqual(META_DESCRIPTION_LIMIT);
    expect(result.endsWith("…")).toBe(true);
    expect(result).not.toMatch(/\s…$/);
    expect(summarize("  Short\n text. ")).toBe("Short text.");
  });

  it("picks the first non-empty text", () => {
    expect(firstText(null, "  ", undefined, " Opis ")).toBe("Opis");
    expect(firstText(null, "")).toBeNull();
  });

  it("adds the page number from page 2", () => {
    expect(withPageNumber("Explore", 1)).toBe("Explore");
    expect(withPageNumber("Explore", 3)).toBe("Explore — Page 3");
  });
});

describe("serializeJsonLd", () => {
  it("does not let backend content close the <script> tag", () => {
    const json = serializeJsonLd({ name: "</script><script>alert(1)</script> & co" });
    expect(json).not.toContain("<");
    expect(json).not.toContain(">");
    expect(JSON.parse(json)).toEqual({ name: "</script><script>alert(1)</script> & co" });
  });
});

describe("getCatalogSeo — indexing of catalog pages", () => {
  const seo = (search: string, options: { totalPages?: number; basePath?: string; isCollection?: boolean } = {}) =>
    getCatalogSeo({
      basePath: options.basePath ?? "/explore",
      state: parseCatalogUrl(new URLSearchParams(search), vocabulary),
      totalPages: options.totalPages ?? 3,
      isCollection: options.isCollection ?? false,
    });
  const vocabulary = {
    categories: [
      { id: "pcat_running", handle: "running" },
      { id: "pcat_retro", handle: "retro" },
    ],
    colors: ["Black"],
    sizes: ["42"],
  };

  it("Explore and the category page are indexed with a self canonical and next", () => {
    expect(seo("")).toEqual({ indexable: true, canonicalPath: "/explore", prevPath: null, nextPath: "/explore?page=2" });
    expect(seo("category=running", { totalPages: 1 })).toEqual({
      indexable: true,
      canonicalPath: "/explore?category=running",
      prevPath: null,
      nextPath: null,
    });
  });

  it("pagination pages have their own canonical and prev/next", () => {
    expect(seo("category=running&page=2")).toEqual({
      indexable: true,
      canonicalPath: "/explore?category=running&page=2",
      prevPath: "/explore?category=running",
      nextPath: "/explore?category=running&page=3",
    });
    expect(seo("page=3")).toMatchObject({ prevPath: "/explore?page=2", nextPath: null });
  });

  it("sorting points the canonical to the unsorted page (page 1), without prev/next", () => {
    expect(seo("sort=price-asc&page=2")).toEqual({ indexable: true, canonicalPath: "/explore", prevPath: null, nextPath: null });
  });

  it("filters, search and multiple categories → excluded from the index, without canonical", () => {
    for (const search of ["q=runner", "color=Black", "size=42", "availability=in-stock", "customizable=true", "category=running,retro"]) {
      expect(seo(search), search).toEqual({ indexable: false, canonicalPath: null, prevPath: null, nextPath: null });
    }
  });

  it("collection: indexed without filters, a category within a collection is a filter", () => {
    const options = { basePath: "/collections/new-arrivals", isCollection: true };
    expect(seo("", options)).toMatchObject({ indexable: true, canonicalPath: "/collections/new-arrivals" });
    expect(seo("category=running", options)).toMatchObject({ indexable: false });
  });
});

describe("product SEO", () => {
  const catalog = createMockCatalogSource();

  it("title and description from product data, overrides from metadata.seo_* take precedence", async () => {
    const product = await catalog.getProductByHandle("urban-runner");
    expect(getProductTitle(product)).toBe("Urban Runner");
    expect(getProductDescription(product, "FORME")).toBe(summarize(product.description ?? ""));

    const overridden: Product = { ...product, seo: { title: "Urban Runner high-top", description: "Custom." } };
    expect(getProductTitle(overridden)).toBe("Urban Runner high-top");
    expect(getProductDescription(overridden, "FORME")).toBe("Custom.");

    const bare: Product = { ...product, description: null, subtitle: null };
    expect(getProductDescription(bare, "FORME")).toBe("Shop Urban Runner — Lifestyle at FORME.");
  });

  it("Open Graph product:* from the “from” price and availability", async () => {
    const product = await catalog.getProductByHandle("urban-runner");
    const meta = Object.fromEntries(productOpenGraphMeta(product).map((item) => [item.property, item.content]));
    expect(meta).toMatchObject({
      "product:price:amount": "429.00",
      "product:price:currency": "PLN",
      "product:availability": getProductAvailability(product) === "out_of_stock" ? "out of stock" : "in stock",
      "product:condition": "new",
      "product:brand": "FORME",
    });
  });

  it("Product structured data: variant offers with price, currency, availability and variant URL", async () => {
    const product = await catalog.getProductByHandle("urban-runner");
    const site = new URL("https://shop.example.com");
    const data = productJsonLd({
      product,
      siteName: "FORME",
      url: "https://shop.example.com/products/urban-runner",
      images: ["https://shop.example.com/_image?x=1"],
      toAbsolute: (path) => new URL(path, site).href,
    });
    expect(data).toMatchObject({
      "@type": "Product",
      name: "Urban Runner",
      brand: { "@type": "Brand", name: "FORME" },
      category: "Lifestyle",
      image: ["https://shop.example.com/_image?x=1"],
    });
    const offers = data["offers"];
    if (!Array.isArray(offers)) throw new Error("expected offers");
    expect(offers).toHaveLength(product.variants.length);
    const variant = product.variants[0];
    if (!variant) throw new Error("expected a variant");
    expect(offers[0]).toMatchObject({
      "@type": "Offer",
      url: `https://shop.example.com/products/urban-runner?variant=${variant.id}`,
      price: "429.00",
      priceCurrency: "PLN",
      sku: variant.sku,
      availability: "https://schema.org/OutOfStock",
    });
  });

  it("product availability: one available variant is enough; unknown is not declared", async () => {
    const product = await catalog.getProductByHandle("urban-runner");
    const withAvailability = (values: Availability[]): Product => ({
      ...product,
      variants: values.map((availability, index) => ({ ...product.variants[0]!, id: `v${index}`, availability })),
    });
    expect(getProductAvailability(withAvailability(["out_of_stock", "low_stock"]))).toBe("low_stock");
    expect(getProductAvailability(withAvailability(["out_of_stock", "out_of_stock"]))).toBe("out_of_stock");
    expect(getProductAvailability(withAvailability(["unknown"]))).toBe("unknown");
    const meta = productOpenGraphMeta(withAvailability(["unknown"])).map((item) => item.property);
    expect(meta).not.toContain("product:availability");
  });
});

describe("structured data", () => {
  it("breadcrumb and the page's product list with positions", () => {
    expect(breadcrumbJsonLd([{ name: "Home", url: "https://s.example/" }, { name: "Running", url: "https://s.example/x" }])).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://s.example/" },
        { "@type": "ListItem", position: 2, name: "Running", item: "https://s.example/x" },
      ],
    });
    const page = collectionPageJsonLd({
      name: "Running",
      description: "d",
      url: "https://s.example/explore?category=running&page=2",
      products: [{ name: "A", url: "https://s.example/products/a" }],
      startPosition: 10,
    });
    expect(page["mainEntity"]).toMatchObject({ numberOfItems: 1, itemListElement: [{ position: 10, url: "https://s.example/products/a" }] });
  });

  it("WebSite with a search action only when a search URL exists", () => {
    const withSearch = websiteJsonLd({ name: "FORME", url: "https://s.example/", inLanguage: "en", searchUrl: "https://s.example/explore?q={search_term_string}" });
    expect(withSearch["potentialAction"]).toMatchObject({ "@type": "SearchAction" });
    expect(websiteJsonLd({ name: "FORME", url: "https://s.example/", inLanguage: "en", searchUrl: null })).not.toHaveProperty("potentialAction");
    expect(organizationJsonLd({ name: "FORME", url: "https://s.example/", description: "d" })).toMatchObject({ "@id": "https://s.example/#organization" });
  });
});

describe("sitemap and robots.txt", () => {
  it("includes the homepage, Explore, categories with products, collections and products", async () => {
    const catalog = createMockCatalogSource();
    const [{ products }, categories, collections] = await Promise.all([
      catalog.listProducts(),
      catalog.listCategories(),
      catalog.listCollections(),
    ]);
    const emptyCategory = { ...categories[0]!, id: "pcat_empty", handle: "empty" };
    const paths = sitemapPaths({ products, categories: [...categories, emptyCategory], collections });
    expect(paths.slice(0, 2)).toEqual(["/", "/explore"]);
    expect(paths).toContain("/explore?category=running");
    expect(paths).not.toContain("/explore?category=empty");
    expect(paths).toContain("/collections/new-arrivals");
    expect(paths).toContain("/products/urban-runner");
    expect(paths.filter((path) => path.startsWith("/products/"))).toHaveLength(products.length);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("builds valid XML with escaped absolute URLs", () => {
    const xml = buildSitemapXml(["/", "/explore?category=a&b"], new URL("https://shop.example.com"));
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain("<loc>https://shop.example.com/</loc>");
    expect(xml).toContain("<loc>https://shop.example.com/explore?category=a&amp;b</loc>");
  });

  it("robots.txt points to the sitemap only when `site` is configured", () => {
    expect(buildRobotsTxt(undefined)).toBe("User-agent: *\nAllow: /\nDisallow: /api/\n");
    expect(buildRobotsTxt(new URL("https://shop.example.com"))).toContain("Sitemap: https://shop.example.com/sitemap.xml");
  });
});
