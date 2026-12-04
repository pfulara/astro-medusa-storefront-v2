import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import ActiveFilters from "@/components/catalog/ActiveFilters.astro";
import Pagination from "@/components/catalog/Pagination.astro";
import { DEFAULT_CATALOG_STATE } from "@/lib/catalog/url-state";
import type { CatalogFacets } from "@/lib/store/types";

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create();
});

const facets: CatalogFacets = {
  categories: [{ id: "pcat_retro", name: "Retro", value: "retro", count: 2 }],
  colors: [],
  sizes: [],
  inStockCount: 12,
};

describe("Pagination", () => {
  it("does not render for a single page", async () => {
    const html = await container.renderToString(Pagination, {
      props: { basePath: "/explore", state: DEFAULT_CATALOG_STATE, totalPages: 1 },
    });
    expect(html.trim()).toBe("");
  });

  it("marks the current page and keeps filters in links", async () => {
    const html = await container.renderToString(Pagination, {
      props: { basePath: "/explore", state: { ...DEFAULT_CATALOG_STATE, colors: ["Black"], page: 2 }, totalPages: 3 },
    });
    expect(html).toContain('aria-label="Pagination"');
    expect(html).toMatch(/aria-current="page"[^>]*>.*2/s);
    expect(html).toContain('href="/explore?color=Black"');
    expect(html).toContain('href="/explore?color=Black&amp;page=3"');
    expect(html).toContain('aria-label="Previous page"');
    expect(html).toContain('aria-label="Next page"');
  });

  it("shortens a long page list with an ellipsis", async () => {
    const html = await container.renderToString(Pagination, {
      props: { basePath: "/explore", state: { ...DEFAULT_CATALOG_STATE, page: 6 }, totalPages: 12 },
    });
    expect(html).toContain("…");
    expect(html).toContain("page=12");
    expect(html).not.toContain("page=3\"");
  });
});

describe("ActiveFilters", () => {
  it("does not render without filters", async () => {
    const html = await container.renderToString(ActiveFilters, {
      props: { basePath: "/explore", state: { ...DEFAULT_CATALOG_STATE, sort: "price-asc" }, facets },
    });
    expect(html.trim()).toBe("");
  });

  it("each chip removes one filter, and \"Clear all\" keeps the sorting", async () => {
    const html = await container.renderToString(ActiveFilters, {
      props: {
        basePath: "/explore",
        state: { ...DEFAULT_CATALOG_STATE, categories: ["retro"], colors: ["Black"], sort: "price-asc", page: 2 },
        facets,
      },
    });
    expect(html).toContain('aria-label="Remove filter: Retro"');
    expect(html).toContain('href="/explore?color=Black&amp;sort=price-asc"');
    expect(html).toContain('href="/explore?category=retro&amp;sort=price-asc"');
    expect(html).toMatch(/href="\/explore\?sort=price-asc"[^>]*>\s*Clear all/);
  });
});
