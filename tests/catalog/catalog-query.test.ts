import { beforeAll, describe, expect, it } from "vitest";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { normalizeText, runCatalogQuery, sortProducts } from "@/lib/store/catalog-query";
import type { CatalogSource } from "@/lib/store/contracts";
import type { Product, ProductCategory } from "@/lib/store/types";

let catalog: CatalogSource;
let products: Product[];
let categories: ProductCategory[];

beforeAll(async () => {
  catalog = createMockCatalogSource();
  products = (await catalog.listProducts()).products;
  categories = await catalog.listCategories();
});

const handles = (list: readonly Product[]) => list.map((product) => product.handle);

describe("runCatalogQuery — filters", () => {
  it("with no criteria returns the whole range in catalog order", () => {
    const result = runCatalogQuery(products, {}, categories);
    expect(result.count).toBe(13);
    expect(handles(result.products)).toEqual(handles(products));
  });

  it("searches by title, description, category and colors — case- and diacritic-insensitive", () => {
    expect(handles(runCatalogQuery(products, { q: "URBAN" }, categories).products)).toEqual(["urban-runner"]);
    expect(runCatalogQuery(products, { q: "trail" }, categories).count).toBeGreaterThan(0);
    expect(handles(runCatalogQuery(products, { q: "lavender" }, categories).products)).toEqual(["cloud-pace"]);
    expect(runCatalogQuery(products, { q: "Rétro" }, categories).count).toBe(runCatalogQuery(products, { q: "retro" }, categories).count);
    expect(runCatalogQuery(products, { q: "zzz-nothing" }, categories).count).toBe(0);
  });

  it("filters by categories (OR)", () => {
    expect(runCatalogQuery(products, { categoryIds: ["pcat_outdoor"] }, categories).count).toBe(2);
    expect(runCatalogQuery(products, { categoryIds: ["pcat_outdoor", "pcat_retro"] }, categories).count).toBe(4);
  });

  it("filters by color (OR, case-insensitive)", () => {
    expect(handles(runCatalogQuery(products, { colors: ["black / white"] }, categories).products)).toEqual(["night-shift"]);
    expect(runCatalogQuery(products, { colors: ["Stone", "Navy / Gum"] }, categories).count).toBe(2);
  });

  it("variant filters apply to a single variant: color + size + availability", () => {
    // Urban Runner: the Grape / Teal / EU 40 variant is sold out.
    const withoutStock = runCatalogQuery(products, { colors: ["Grape / Teal"], sizes: ["40"] }, categories);
    expect(handles(withoutStock.products)).toContain("urban-runner");
    const inStock = runCatalogQuery(products, { colors: ["Grape / Teal"], sizes: ["40"], inStockOnly: true }, categories);
    expect(handles(inStock.products)).not.toContain("urban-runner");
  });

  it("size alone does not narrow (every product has all sizes in the mock data)", () => {
    expect(runCatalogQuery(products, { sizes: ["45"] }, categories).count).toBe(12);
  });

  it("combines filters (AND between facets)", () => {
    const result = runCatalogQuery(products, { categoryIds: ["pcat_running"], colors: ["Cloud White"] }, categories);
    expect(result.products.every((product) => product.categories.some((category) => category.id === "pcat_running"))).toBe(true);
    expect(handles(result.products)).toEqual(["pace-pro"]);
  });
});

describe("runCatalogQuery — facets", () => {
  it("a facet's count ignores its own selection and respects the other filters", () => {
    const result = runCatalogQuery(products, { categoryIds: ["pcat_outdoor"] }, categories);
    // Category counts do not depend on the selected category (OR within a facet).
    expect(result.facets.categories.map((facet) => [facet.value, facet.count])).toEqual([
      ["lifestyle", 5],
      ["running", 3],
      ["outdoor", 2],
      ["retro", 2],
      ["accessories", 1],
    ]);
    // Color counts respect the selected category.
    expect(result.facets.colors.find((facet) => facet.value === "Stone")?.count).toBe(1);
    expect(result.facets.colors.find((facet) => facet.value === "Grape / Teal")?.count).toBe(0);
  });

  it("facets are sorted deterministically", () => {
    const { facets } = runCatalogQuery(products, {}, categories);
    expect(facets.sizes.map((facet) => facet.value)).toEqual(["40", "41", "42", "43", "44", "45"]);
    const colors = facets.colors.map((facet) => facet.value);
    expect(colors).toEqual([...colors].sort((a, b) => a.localeCompare(b, "en")));
    expect(facets.inStockCount).toBe(13);
  });
});

describe("sorting and pagination", () => {
  it("sorts by minimum price (integer, same currency) in both directions", () => {
    const asc = sortProducts(products, "price-asc").map((product) => product.priceRange?.min.amount);
    expect(asc).toEqual([...asc].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(sortProducts(products, "price-asc")[0]?.handle).toBe("care-kit");
    expect(sortProducts(products, "price-desc")[0]?.handle).toBe("pace-pro");
  });

  it("sorts by name and stably preserves order on ties", () => {
    const names = sortProducts(products, "name-asc").map((product) => product.title);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(handles(sortProducts(products, "recommended"))).toEqual(handles(products));
  });

  it("products without a price go last regardless of direction", () => {
    const first = products[0];
    if (!first) throw new Error("fixture");
    const withoutPrice: Product = { ...first, id: "x", handle: "no-price", priceRange: null };
    expect(sortProducts([withoutPrice, ...products], "price-asc").at(-1)?.handle).toBe("no-price");
    expect(sortProducts([withoutPrice, ...products], "price-desc").at(-1)?.handle).toBe("no-price");
  });

  it("pagination neither duplicates nor skips results for any sort order", () => {
    for (const sort of ["recommended", "price-asc", "price-desc", "name-asc"] as const) {
      const pageSize = 5;
      const pages = [0, 1, 2].map((page) =>
        runCatalogQuery(products, { sort, limit: pageSize, offset: page * pageSize }, categories).products,
      );
      const all = pages.flat().map((product) => product.id);
      expect(new Set(all).size, sort).toBe(13);
      expect(all, sort).toEqual(sortProducts(products, sort).map((product) => product.id));
    }
  });
});

describe("normalizeText", () => {
  it("strips diacritics, case and extra spaces", () => {
    // "ł" has no NFD decomposition (it is a separate letter), so it stays — a known search limitation.
    expect(normalizeText("  Zażółć   GĘŚLĄ ")).toBe("zazołc gesla");
    expect(normalizeText("Crème Brûlée")).toBe("creme brulee");
  });
});
