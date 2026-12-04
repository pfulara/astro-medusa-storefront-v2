import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import categoriesJson from "@/data/mock/categories.json";
import collectionsJson from "@/data/mock/collections.json";
import productsJson from "@/data/mock/products.json";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { createMockMerchandisingSource } from "@/lib/store/adapters/mock/merchandising";
import { createMockReviewsSource } from "@/lib/store/adapters/mock/reviews";
import { createMockCustomerSource } from "@/lib/store/adapters/mock/customer";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import type { StoreSources } from "@/lib/store/contracts";
import { StoreError } from "@/lib/store/errors";
import { createStoreSources } from "@/lib/store/factory";
import { getHomepage, type HomepageView } from "@/lib/store/services/homepage";

const NOW = new Date("2026-12-15T12:00:00.000Z");

function mockSources(overrides: Partial<StoreSources> = {}): StoreSources {
  return {
    mode: "mock",
    catalog: createMockCatalogSource(),
    cart: createMockCartSource(),
    checkout: createMockCheckoutSource(),
    merchandising: createMockMerchandisingSource(),
    reviews: createMockReviewsSource(),
    customer: createMockCustomerSource(),
    ...overrides,
  };
}

async function loadView(sources: StoreSources, now = NOW): Promise<HomepageView> {
  const result = await getHomepage({ sources, now });
  if (result.status !== "ok") throw new Error(`Expected ok, got ${result.error.code}`);
  return result.data;
}

describe("getHomepage", () => {
  // Section errors are logged on the server — in tests we silence and verify the log.
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    errorLog.mockRestore();
  });

  it("assembles a complete page from mock data", async () => {
    const view = await loadView(mockSources());

    expect(view.mode).toBe("mock");
    expect(view.hero.title).toBe("Made for every version of you.");
    expect(view.announcement).toMatchObject({ status: "ok", data: { id: "promo_welcome", code: "FIRSTSTEP10" } });
    expect(view.sections.map((section) => section.type)).toEqual([
      "product_collection",
      "campaign",
      "product_collection",
      "editorial",
    ]);

    const [newArrivals, campaign, bestSellers] = view.sections;
    expect(newArrivals?.type === "product_collection" && newArrivals.result.status === "ok"
      ? newArrivals.result.data.products.map((product) => product.id)
      : null).toEqual(["prod_urban_runner", "prod_cloud_pace", "prod_terra_trail", "prod_studio_01"]);
    expect(bestSellers?.type === "product_collection" && bestSellers.result.status === "ok"
      ? bestSellers.result.data.products
      : []).toHaveLength(4);
    expect(campaign?.type === "campaign" && campaign.result.status === "ok"
      ? campaign.result.data?.products.map((product) => product.id)
      : null).toEqual(["prod_terra_trail", "prod_summit_ridge", "prod_night_shift"]);

    expect(view.categories.status === "ok" ? view.categories.data.map((tile) => [tile.category.handle, tile.productCount]) : null).toEqual([
      ["lifestyle", 5],
      ["running", 3],
      ["outdoor", 2],
      ["retro", 2],
      ["accessories", 1],
    ]);
    expect(view.secondaryCampaigns.status === "ok" ? view.secondaryCampaigns.data.map((c) => c.promotion.id) : null).toEqual([
      "promo_last_sizes",
    ]);
    expect(view.reviews.status === "ok" ? view.reviews.data.map((r) => r.product?.handle) : null).toEqual([
      "urban-runner",
      "cloud-pace",
      "court-classic",
    ]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("hides promotions outside the date window (without an error)", async () => {
    const view = await loadView(mockSources(), new Date("2027-03-15T00:00:00.000Z"));
    expect(view.announcement).toEqual({ status: "ok", data: null });
    const campaign = view.sections.find((section) => section.type === "campaign");
    expect(campaign?.type === "campaign" ? campaign.result : null).toEqual({ status: "ok", data: null });
  });

  it("an empty collection yields an empty product list (the section is skipped), not substitute products", async () => {
    const catalog = createMockCatalogSource({
      products: productsJson,
      categories: categoriesJson,
      collections: {
        collections: collectionsJson.collections.map((collection) =>
          collection.id === "pcol_new_arrivals" ? { ...collection, metadata: { ...collection.metadata, product_ids: [] } } : collection,
        ),
      },
    });
    const view = await loadView(mockSources({ catalog }));
    const newArrivals = view.sections[0];
    expect(newArrivals?.type === "product_collection" ? newArrivals.result : null).toMatchObject({
      status: "ok",
      data: { products: [] },
    });
  });

  it("a catalog source error is an explicit section error, not an empty list", async () => {
    const failing = createMockCatalogSource();
    failing.getCollectionById = async () => {
      throw new StoreError("backend_unavailable", "connect ECONNREFUSED");
    };
    const view = await loadView(mockSources({ catalog: failing }));

    const newArrivals = view.sections[0];
    expect(newArrivals?.type === "product_collection" ? newArrivals.result : null).toEqual({
      status: "error",
      error: { code: "backend_unavailable", message: expect.stringContaining("not responding") },
    });
    // The UI message contains no technical details — those go only to the server log.
    expect(JSON.stringify(view)).not.toContain("ECONNREFUSED");
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining("ECONNREFUSED"));
    // The remaining sections work independently.
    expect(view.categories.status).toBe("ok");
  });

  it("a missing campaign promotion is a not_found error of that section", async () => {
    const merchandising = createMockMerchandisingSource({
      homepage: {
        hero: { title: "Hero", image: "https://images.unsplash.com/x" },
        sections: [{ id: "s1", type: "campaign", promotion_id: "promo_ghost" }],
      },
      promotions: { promotions: [] },
    });
    const view = await loadView(mockSources({ merchandising }));
    const campaign = view.sections.find((section) => section.type === "campaign");
    expect(campaign?.type === "campaign" ? campaign.result : null).toMatchObject({
      status: "error",
      error: { code: "not_found" },
    });
  });

  it("a homepage content error blocks the page with an explicit error", async () => {
    const merchandising = createMockMerchandisingSource({ homepage: { hero: null, sections: [] }, promotions: { promotions: [] } });
    const result = await getHomepage({ sources: mockSources({ merchandising }), now: NOW });
    expect(result).toMatchObject({ status: "error", error: { code: "invalid_data" } });
  });

  it("medusa mode does not fall back to mock data — an unavailable backend is an explicit error", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sources = createStoreSources({ mode: "medusa", backendUrl: "http://127.0.0.1:9", publishableKey: "pk_test" });
    expect(sources.mode).toBe("medusa");

    const result = await getHomepage({ sources, now: NOW });
    expect(result).toMatchObject({ status: "error", error: { code: "backend_unavailable" } });
    await expect(sources.catalog.listProducts()).rejects.toMatchObject({ code: "backend_unavailable" });
    // Medusa has no reviews module — the store has no reviews (demo reviews are not shown).
    await expect(sources.reviews.listReviews()).resolves.toEqual([]);
    errorLog.mockRestore();
  });

  it("mock mode requires no environment variables", async () => {
    const sources = createStoreSources({ mode: "mock" });
    expect((await loadView(sources)).mode).toBe("mock");
  });
});

describe("getHomepage — fresh store (stage 16)", () => {
  let warnLog: ReturnType<typeof vi.spyOn>;
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnLog = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    warnLog.mockRestore();
    errorLog.mockRestore();
  });

  const ghostCampaign = {
    id: "promo_ghost_campaign",
    handle: "ghost",
    type: "campaign",
    title: "Ghost edit",
    status: "active",
    placement: "homepage_secondary",
    image: "https://images.unsplash.com/x",
    product_ids: ["prod_does_not_exist"],
  };

  function freshStoreContent() {
    return createMockMerchandisingSource({
      homepage: {
        hero: { title: "Hero", image: "https://images.unsplash.com/x" },
        sections: [
          { id: "s_new", type: "product_collection", title: "New arrivals", collection_id: "pcol_missing", limit: 4 },
          { id: "s_campaign", type: "campaign", promotion_id: "promo_ghost_campaign" },
          { id: "s_editorial", type: "editorial", title: "Make it yours", image: "https://images.unsplash.com/x" },
        ],
      },
      promotions: { promotions: [{ ...ghostCampaign, placement: "homepage_hero" }, { ...ghostCampaign, id: "promo_ghost_2" }] },
    });
  }

  it("a missing collection and a campaign without products are skipped; the “Latest” section with the newest products", async () => {
    const view = await loadView(mockSources({ merchandising: freshStoreContent() }));
    expect(view.sections.map((section) => section.type)).toEqual(["latest", "campaign", "editorial"]);
    const [latest, campaign] = view.sections;
    expect(latest?.type === "latest" && latest.result.status === "ok" ? latest.result.data.products.length : 0).toBe(4);
    expect(campaign?.type === "campaign" ? campaign.result : null).toEqual({ status: "ok", data: null });
    expect(view.secondaryCampaigns).toEqual({ status: "ok", data: [] });
    expect(warnLog).toHaveBeenCalledWith(expect.stringContaining('collection "pcol_missing" does not exist'));
    expect(warnLog).toHaveBeenCalledWith(expect.stringContaining('campaign "promo_ghost_campaign" skipped'));
    // Missing content is not a failure — nothing goes to the error log.
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("categories and collections work unchanged when the collection sections resolve (without “Latest”)", async () => {
    const view = await loadView(mockSources());
    expect(view.sections.some((section) => section.type === "latest")).toBe(false);
  });

  it("a backend failure still yields an explicit section error, not “Latest”", async () => {
    const catalog = createMockCatalogSource();
    const failing = { ...catalog, getCollectionById: () => Promise.reject(new StoreError("backend_unavailable", "ECONNREFUSED")) };
    const view = await loadView(mockSources({ catalog: failing, merchandising: freshStoreContent() }));
    expect(view.sections[0]).toMatchObject({ type: "product_collection", result: { status: "error", error: { code: "backend_unavailable" } } });
    expect(view.sections.some((section) => section.type === "latest")).toBe(false);
  });

  it("a category image from metadata.image replaces the product thumbnail; without it — the thumbnail", async () => {
    const categories = {
      product_categories: categoriesJson.product_categories.map((category, index) =>
        index === 0 ? { ...category, metadata: { image: "https://cdn.example.com/lifestyle.jpg", image_alt: "Lifestyle shoes" } } : category,
      ),
    };
    const catalog = createMockCatalogSource({ products: productsJson, categories, collections: collectionsJson });
    const view = await loadView(mockSources({ catalog }));
    if (view.categories.status !== "ok") throw new Error("categories");
    const [first, second] = view.categories.data;
    expect(first?.image).toMatchObject({ url: "https://cdn.example.com/lifestyle.jpg", alt: "Lifestyle shoes" });
    expect(second?.category.image).toBeNull();
    expect(second?.image).not.toBeNull();
  });
});
