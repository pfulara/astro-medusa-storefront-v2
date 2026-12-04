import { describe, expect, it } from "vitest";
import categoriesJson from "@/data/mock/categories.json";
import collectionsJson from "@/data/mock/collections.json";
import productsJson from "@/data/mock/products.json";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { StoreError } from "@/lib/store/errors";

describe("mock catalog adapter", () => {
  const catalog = createMockCatalogSource();

  it("returns collection products in curated order, with a limit and an integer count", async () => {
    const result = await catalog.listProducts({ collectionId: "pcol_best_sellers", limit: 4 });
    expect(result.count).toBe(5);
    expect(result.products.map((product) => product.id)).toEqual([
      "prod_urban_runner",
      "prod_cloud_pace",
      "prod_court_classic",
      "prod_velocity_knit",
    ]);
  });

  it("filters by IDs preserving their order and skips nonexistent ones", async () => {
    const result = await catalog.listProducts({ ids: ["prod_pace_pro", "prod_missing", "prod_daybreak"] });
    expect(result.products.map((product) => product.id)).toEqual(["prod_pace_pro", "prod_daybreak"]);
  });

  it("filters by category and paginates", async () => {
    const all = await catalog.listProducts({ categoryId: "pcat_lifestyle" });
    expect(all.count).toBe(5);
    const page = await catalog.listProducts({ categoryId: "pcat_lifestyle", limit: 2, offset: 2 });
    expect(page.products).toHaveLength(2);
    expect(page.products[0]?.id).toBe(all.products[2]?.id);
    expect(page.count).toBe(5);
  });

  it("returns a product by handle and categories sorted by rank", async () => {
    await expect(catalog.getProductByHandle("terra-trail")).resolves.toMatchObject({ id: "prod_terra_trail" });
    const categories = await catalog.listCategories();
    expect(categories.map((category) => category.handle)).toEqual(["lifestyle", "running", "outdoor", "retro", "accessories"]);
  });

  it("reports not_found for nonexistent records", async () => {
    await expect(catalog.getProductByHandle("nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(catalog.getCollectionById("nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(catalog.listProducts({ collectionId: "nope" })).rejects.toMatchObject({ code: "not_found" });
    await expect(catalog.listProducts({ categoryId: "nope" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("reports invalid_input for invalid pagination", async () => {
    await expect(catalog.listProducts({ limit: -1 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(catalog.listProducts({ offset: 1.5 })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("returns copies — modifying the result does not change the adapter state", async () => {
    const first = await catalog.getProductByHandle("urban-runner");
    first.title = "Mutated";
    first.images.length = 0;
    const second = await catalog.getProductByHandle("urban-runner");
    expect(second.title).toBe("Urban Runner");
    expect(second.images.length).toBeGreaterThan(0);
    expect(productsJson.products[0]?.title).toBe("Urban Runner");
  });

  it("corrupted data ends in an invalid_data error, not an empty list", async () => {
    const broken = createMockCatalogSource({
      products: { products: [{ id: "prod_x", handle: "x" }] },
      categories: categoriesJson,
      collections: collectionsJson,
    });
    const error = await broken.listProducts().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ code: "invalid_data" });
  });

  it("a collection pointing to a nonexistent product is a data error", async () => {
    const broken = createMockCatalogSource({
      products: productsJson,
      categories: categoriesJson,
      collections: { collections: [{ id: "c", title: "C", handle: "c", metadata: { product_ids: ["prod_ghost"] } }] },
    });
    await expect(broken.listProducts({ collectionId: "c" })).rejects.toMatchObject({ code: "invalid_data" });
  });
});
