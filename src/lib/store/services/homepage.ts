import type { StoreSources } from "../contracts";
import { StoreError } from "../errors";
import { getStoreSources } from "../factory";
import type {
  CampaignSectionContent,
  EditorialSectionContent,
  HomepageHero,
  Product,
  ProductCategory,
  ProductCollection,
  ProductCollectionSectionContent,
  ProductImage,
  Promotion,
  Review,
  StoreMode,
} from "../types";
import { isPromotionActive } from "./merchandising";
import { settle, type LoadResult } from "./result";

/**
 * Homepage data composition. Each piece is loaded independently:
 * an error in one (e.g. a collection) gives an explicit error state for that section, while the other
 * sections render normally. A homepage content error blocks the whole page.
 *
 * Missing content is not a failure (stage 16 — a fresh Medusa store): a collection section
 * that is not in the catalog, and a campaign without any existing product, are
 * skipped with a log entry. When no collection section resolves,
 * the page gets an automatic "Latest" section with the newest products.
 * A backend error still produces an explicit error state.
 */

export interface CampaignView {
  promotion: Promotion;
  products: Product[];
}

export interface CategoryTile {
  category: ProductCategory;
  /** Category image (`metadata.image`) or the thumbnail of the category's first product. */
  image: ProductImage | null;
  productCount: number;
}

export interface ReviewView {
  review: Review;
  product: Pick<Product, "id" | "handle" | "title"> | null;
}

export type HomepageSectionView =
  | {
      type: "product_collection";
      content: ProductCollectionSectionContent;
      result: LoadResult<{ collection: ProductCollection; products: Product[] }>;
    }
  | {
      /** Fallback: newest products when no collection section resolved. */
      type: "latest";
      content: ProductCollectionSectionContent;
      result: LoadResult<{ products: Product[] }>;
    }
  | {
      type: "campaign";
      content: CampaignSectionContent;
      /** `null` — promotion inactive (outside the date window or disabled); the section is skipped. */
      result: LoadResult<CampaignView | null>;
    }
  | { type: "editorial"; content: EditorialSectionContent };

export interface HomepageView {
  mode: StoreMode;
  hero: HomepageHero;
  /** `null` — no configured or active announcement promotion. */
  announcement: LoadResult<Promotion | null>;
  categories: LoadResult<CategoryTile[]>;
  sections: HomepageSectionView[];
  /** Active campaigns with placement `homepage_secondary`. */
  secondaryCampaigns: LoadResult<CampaignView[]>;
  reviews: LoadResult<ReviewView[]>;
}

export interface HomepageOptions {
  sources?: StoreSources;
  /** Point in time used to evaluate promotion activity (injected in tests). */
  now?: Date;
  reviewsLimit?: number;
}

/** Content of the "Latest" section — starter text, not the store's editorial data. */
export const LATEST_SECTION: ProductCollectionSectionContent = {
  type: "product_collection",
  id: "section_latest",
  eyebrow: "JUST IN",
  title: "Latest",
  description: "The newest pairs in the store.",
  collectionId: "",
  limit: 4,
  cta: { label: "Explore all", href: "/explore" },
};

/** The campaign promotion references products none of which exist — the section has nothing to show. */
function isEmptyCampaign(promotion: Promotion, products: readonly Product[]): boolean {
  if (promotion.productIds.length === 0 || products.length > 0) return false;
  console.warn(`[store] campaign "${promotion.id}" skipped — none of its products exist in the catalog`);
  return true;
}

function isNotFound(error: unknown): boolean {
  return error instanceof StoreError && error.code === "not_found";
}

async function loadCampaignProducts(sources: StoreSources, promotion: Promotion): Promise<Product[]> {
  if (promotion.productIds.length === 0) return [];
  const { products } = await sources.catalog.listProducts({ ids: promotion.productIds });
  if (products.length !== promotion.productIds.length) {
    const found = new Set(products.map((product) => product.id));
    const missing = promotion.productIds.filter((id) => !found.has(id));
    // A product may have been withdrawn from the catalog — the campaign shows the rest, but we log the discrepancy.
    console.warn(`[store] promotion "${promotion.id}" references unavailable products: ${missing.join(", ")}`);
  }
  return products;
}

export async function getHomepage(options: HomepageOptions = {}): Promise<LoadResult<HomepageView>> {
  const sources = options.sources ?? getStoreSources();
  const now = options.now ?? new Date();
  const reviewsLimit = options.reviewsLimit ?? 3;

  const contentResult = await settle("homepage content", () => sources.merchandising.getHomepageContent());
  if (contentResult.status === "error") return contentResult;
  const content = contentResult.data;

  // Shared, one-time fetch of promotions for the announcement and campaigns.
  const promotionsPromise = sources.merchandising.listPromotions();
  const findPromotion = async (id: string): Promise<Promotion> => {
    const promotion = (await promotionsPromise).find((candidate) => candidate.id === id);
    if (!promotion) throw new StoreError("not_found", `Promotion "${id}" not found`);
    return promotion;
  };
  // Prevents an "unhandled rejection" before the first section reads the result — the error still reaches settle().
  promotionsPromise.catch(() => undefined);

  const announcementPromise = settle("announcement", async () => {
    if (content.announcementPromotionId === null) return null;
    const promotion = await findPromotion(content.announcementPromotionId);
    return isPromotionActive(promotion, now) ? promotion : null;
  });

  const sectionsPromise = Promise.all(
    content.sections.map(async (section): Promise<HomepageSectionView | null> => {
      switch (section.type) {
        case "product_collection": {
          const result = await settle(`section "${section.id}"`, async () => {
            let collection: ProductCollection;
            try {
              collection = await sources.catalog.getCollectionById(section.collectionId);
            } catch (error) {
              if (!isNotFound(error)) throw error;
              console.warn(`[store] homepage section "${section.id}" skipped — collection "${section.collectionId}" does not exist`);
              return null;
            }
            const query = section.limit === null ? { collectionId: collection.id } : { collectionId: collection.id, limit: section.limit };
            const { products } = await sources.catalog.listProducts(query);
            return { collection, products };
          });
          if (result.status === "error") return { type: section.type, content: section, result };
          if (result.data === null) return null;
          return { type: section.type, content: section, result: { status: "ok", data: result.data } };
        }
        case "campaign":
          return {
            type: section.type,
            content: section,
            result: await settle(`section "${section.id}"`, async () => {
              const promotion = await findPromotion(section.promotionId);
              if (!isPromotionActive(promotion, now)) return null;
              const products = await loadCampaignProducts(sources, promotion);
              return isEmptyCampaign(promotion, products) ? null : { promotion, products };
            }),
          };
        case "editorial":
          return { type: section.type, content: section };
      }
    }),
  );

  const categoriesPromise = settle("categories", async () => {
    const categories = await sources.catalog.listCategories();
    const tiles = await Promise.all(
      categories.map(async (category): Promise<CategoryTile> => {
        const { products, count } = await sources.catalog.listProducts({ categoryId: category.id, limit: 1 });
        return { category, image: category.image ?? products[0]?.thumbnail ?? null, productCount: count };
      }),
    );
    // A category without products leads to no content — we do not expose it on the homepage.
    return tiles.filter((tile) => tile.productCount > 0);
  });

  const secondaryPromise = settle("secondary campaigns", async () => {
    const promotions = (await promotionsPromise).filter(
      (promotion) =>
        promotion.type === "campaign" && promotion.placement === "homepage_secondary" && isPromotionActive(promotion, now),
    );
    const campaigns = await Promise.all(
      promotions.map(async (promotion) => ({ promotion, products: await loadCampaignProducts(sources, promotion) })),
    );
    return campaigns.filter((campaign) => !isEmptyCampaign(campaign.promotion, campaign.products));
  });

  const reviewsPromise = settle("reviews", async () => {
    const reviews = await sources.reviews.listReviews({ limit: reviewsLimit });
    const productIds = [...new Set(reviews.map((review) => review.productId))];
    const { products } =
      productIds.length > 0 ? await sources.catalog.listProducts({ ids: productIds }) : { products: [] };
    return reviews.map((review): ReviewView => {
      const product = products.find((candidate) => candidate.id === review.productId);
      return { review, product: product ? { id: product.id, handle: product.handle, title: product.title } : null };
    });
  });

  const [announcement, resolvedSections, categories, secondaryCampaigns, reviews] = await Promise.all([
    announcementPromise,
    sectionsPromise,
    categoriesPromise,
    secondaryPromise,
    reviewsPromise,
  ]);
  const sections = resolvedSections.filter((section): section is HomepageSectionView => section !== null);

  // Content fallback, not a failure fallback: a section with a backend error blocks "Latest" (the error must stay visible).
  if (!sections.some((section) => section.type === "product_collection")) {
    const latest = await settle("latest products", async () => {
      const { products } = await sources.catalog.listProducts({ limit: LATEST_SECTION.limit ?? 4 });
      return { products };
    });
    sections.unshift({ type: "latest", content: LATEST_SECTION, result: latest });
  }

  return {
    status: "ok",
    data: { mode: sources.mode, hero: content.hero, announcement, categories, sections, secondaryCampaigns, reviews },
  };
}
