import { describe, expect, it } from "vitest";
import {
  catalogHref,
  catalogParamEntries,
  countActiveFilters,
  DEFAULT_CATALOG_STATE,
  parseCatalogUrl,
  serializeCatalogState,
  toCatalogQuery,
  updateCatalogState,
  type CatalogVocabulary,
} from "@/lib/catalog/url-state";

const vocabulary: CatalogVocabulary = {
  categories: [
    { id: "pcat_lifestyle", handle: "lifestyle" },
    { id: "pcat_running", handle: "running" },
    { id: "pcat_retro", handle: "retro" },
  ],
  colors: ["Black", "Blue", "White"],
  sizes: ["40", "41", "42"],
};

const parse = (search: string) => parseCatalogUrl(new URLSearchParams(search), vocabulary);

describe("parseCatalogUrl", () => {
  it("returns the default state without parameters", () => {
    expect(parse("")).toEqual(DEFAULT_CATALOG_STATE);
  });

  it("reads all parameters", () => {
    expect(parse("q=urban&category=retro,lifestyle&color=white&size=41&availability=in-stock&customizable=true&sort=price-desc&page=2")).toEqual({
      q: "urban",
      categories: ["lifestyle", "retro"],
      colors: ["White"],
      sizes: ["41"],
      inStock: true,
      customizable: true,
      sort: "price-desc",
      page: 2,
    });
  });

  it("accepts repeated values (GET form) and comma-separated values", () => {
    expect(parse("color=White&color=black,Blue").colors).toEqual(["Black", "Blue", "White"]);
  });

  it("normalizes invalid values to safe ones", () => {
    const state = parse("sort=cheapest&page=-3&color=Purple&size=99&category=unknown&availability=yes&customizable=1&foo=bar");
    expect(state).toEqual(DEFAULT_CATALOG_STATE);
    expect(parse("page=abc").page).toBe(1);
    expect(parse("page=0").page).toBe(1);
    expect(parse("page=1e3").page).toBe(1);
    expect(parse("page=99999999").page).toBe(1);
  });

  it("trims and limits the search length", () => {
    expect(parse("q=%20%20urban%20%20%20runner%20").q).toBe("urban runner");
    expect(parse(`q=${"a".repeat(300)}`).q).toHaveLength(100);
  });

  it("removes duplicates regardless of letter case", () => {
    expect(parse("color=black,BLACK,Black").colors).toEqual(["Black"]);
  });
});

describe("serializeCatalogState", () => {
  it("omits default values and keeps a stable parameter order", () => {
    expect(serializeCatalogState(DEFAULT_CATALOG_STATE)).toBe("");
    expect(
      serializeCatalogState({ ...DEFAULT_CATALOG_STATE, page: 3, sort: "name-asc", colors: ["Black", "White"], q: "pace pro" }),
    ).toBe("q=pace%20pro&color=Black,White&sort=name-asc&page=3");
  });

  it("is a fixed point: serialize(parse(serialize(s))) === serialize(s)", () => {
    const samples = [
      "q=urban&category=lifestyle,retro&color=Black,White&size=40,42&availability=in-stock&customizable=true&sort=price-asc&page=2",
      "color=Blue",
      "q=a%26b%3Dc",
      "",
    ];
    for (const sample of samples) {
      const once = serializeCatalogState(parse(sample));
      expect(serializeCatalogState(parse(once))).toBe(once);
      expect(once).toBe(sample);
    }
  });

  it("builds an href from a path and state", () => {
    expect(catalogHref("/explore", DEFAULT_CATALOG_STATE)).toBe("/explore");
    expect(catalogHref("/collections/new-arrivals", { ...DEFAULT_CATALOG_STATE, inStock: true })).toBe(
      "/collections/new-arrivals?availability=in-stock",
    );
  });
});

describe("updateCatalogState and helpers", () => {
  const base = { ...DEFAULT_CATALOG_STATE, page: 3, colors: ["Black"] };

  it("changing criteria resets to page 1, changing the page keeps the criteria", () => {
    expect(updateCatalogState(base, { colors: [] })).toMatchObject({ colors: [], page: 1 });
    expect(updateCatalogState(base, { sort: "price-asc" }).page).toBe(1);
    expect(updateCatalogState(base, { page: 2 })).toMatchObject({ colors: ["Black"], page: 2 });
  });

  it("counts active filters (sorting and page are not filters)", () => {
    expect(countActiveFilters(DEFAULT_CATALOG_STATE)).toBe(0);
    expect(countActiveFilters({ ...base, q: "x", inStock: true, sort: "price-asc" })).toBe(3);
  });

  it("returns fields to carry over, omitting the given parameters", () => {
    const state = { ...DEFAULT_CATALOG_STATE, q: "pace", colors: ["Black", "White"], sort: "price-asc" as const, page: 2 };
    expect(catalogParamEntries(state, ["color", "page"])).toEqual([
      ["q", "pace"],
      ["sort", "price-asc"],
    ]);
  });

  it("maps the state to a catalog query (handle → id, page → offset)", () => {
    const state = { ...DEFAULT_CATALOG_STATE, categories: ["retro"], sizes: ["41"], inStock: true, page: 2 };
    expect(toCatalogQuery(state, vocabulary, { pageSize: 9, collectionId: "pcol_x" })).toEqual({
      categoryIds: ["pcat_retro"],
      collectionId: "pcol_x",
      sizes: ["41"],
      inStockOnly: true,
      sort: "recommended",
      limit: 9,
      offset: 9,
    });
  });
});
