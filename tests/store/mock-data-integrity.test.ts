import { describe, expect, it } from "vitest";
import categoriesJson from "@/data/mock/categories.json";
import collectionsJson from "@/data/mock/collections.json";
import homepageJson from "@/data/mock/homepage.json";
import productsJson from "@/data/mock/products.json";
import promotionsJson from "@/data/mock/promotions.json";
import reviewsJson from "@/data/mock/reviews.json";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { createMockMerchandisingSource } from "@/lib/store/adapters/mock/merchandising";
import { createMockReviewsSource } from "@/lib/store/adapters/mock/reviews";

/**
 * Consistency of the shipped mocks: all relations point to existing
 * records, and the whole set passes the adapters' validation. The test guards against
 * errors such as `promo_winter_edit` vs `promo_winter-edit`.
 */
describe("mock data integrity", () => {
  const catalog = createMockCatalogSource();
  const merchandising = createMockMerchandisingSource();
  const reviews = createMockReviewsSource();

  it("all files pass the adapters' validation", async () => {
    await expect(catalog.listProducts()).resolves.toMatchObject({ count: productsJson.products.length });
    await expect(catalog.listCategories()).resolves.toHaveLength(categoriesJson.product_categories.length);
    await expect(catalog.listCollections()).resolves.toHaveLength(collectionsJson.collections.length);
    await expect(merchandising.getHomepageContent()).resolves.toBeDefined();
    await expect(merchandising.listPromotions()).resolves.toHaveLength(promotionsJson.promotions.length);
    await expect(reviews.listReviews()).resolves.toHaveLength(reviewsJson.reviews.length);
  });

  it("IDs and handles are unique", async () => {
    const { products } = await catalog.listProducts();
    const unique = (values: string[]) => new Set(values).size === values.length;
    expect(unique(products.map((product) => product.id))).toBe(true);
    expect(unique(products.map((product) => product.handle))).toBe(true);
    expect(unique(products.flatMap((product) => product.variants.map((variant) => variant.id)))).toBe(true);
    expect(unique(promotionsJson.promotions.map((promotion) => promotion.id))).toBe(true);
  });

  it("relations point to existing records", async () => {
    const { products } = await catalog.listProducts();
    const productIds = new Set(products.map((product) => product.id));
    const categoryIds = new Set((await catalog.listCategories()).map((category) => category.id));
    const collectionIds = new Set((await catalog.listCollections()).map((collection) => collection.id));
    const promotionIds = new Set((await merchandising.listPromotions()).map((promotion) => promotion.id));

    for (const collection of collectionsJson.collections) {
      for (const id of collection.metadata.product_ids) expect(productIds, `${collection.id} → ${id}`).toContain(id);
    }
    for (const product of products) {
      for (const category of product.categories) expect(categoryIds, `${product.id} → ${category.id}`).toContain(category.id);
      if (product.collectionId) expect(collectionIds, `${product.id} → ${product.collectionId}`).toContain(product.collectionId);
    }
    for (const promotion of await merchandising.listPromotions()) {
      for (const id of promotion.productIds) expect(productIds, `${promotion.id} → ${id}`).toContain(id);
    }
    for (const review of await reviews.listReviews()) {
      expect(productIds, `${review.id} → ${review.productId}`).toContain(review.productId);
    }

    const homepage = await merchandising.getHomepageContent();
    if (homepage.announcementPromotionId) expect(promotionIds).toContain(homepage.announcementPromotionId);
    for (const section of homepage.sections) {
      if (section.type === "product_collection") expect(collectionIds, section.id).toContain(section.collectionId);
      if (section.type === "campaign") expect(promotionIds, section.id).toContain(section.promotionId);
    }
    // The same raw object the adapter reads — a check that the test does not bypass the file.
    expect(homepageJson.sections.length).toBe(homepage.sections.length);
  });

  it("prices are integers in the smallest unit, in a single currency", async () => {
    const { products } = await catalog.listProducts();
    for (const product of products) {
      for (const variant of product.variants) {
        expect(variant.price, variant.id).not.toBeNull();
        expect(Number.isSafeInteger(variant.price?.amount.amount)).toBe(true);
        expect(variant.price?.amount.currencyCode).toBe("pln");
      }
    }
    const urbanRunner = products.find((product) => product.handle === "urban-runner");
    expect(urbanRunner?.priceRange?.min).toEqual({ amount: 42900, currencyCode: "pln" });
  });
});
