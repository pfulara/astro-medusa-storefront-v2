import collectionsJson from "@/data/mock/collections.json";
import productsJson from "@/data/mock/products.json";
import type { CatalogSource, MerchandisingSource } from "../../contracts";
import { isStoreError } from "../../errors";
import type { HomepageContent, Promotion } from "../../types";
import { asObject, readString } from "../../validation";
import { createMockMerchandisingSource } from "../mock/merchandising";
import { readListEnvelope } from "../shared/store-api";

/**
 * Merchandising in `medusa` mode.
 *
 * The Medusa Store API does not expose home page content or promotions (promotions
 * and campaigns exist only in the Admin API, and the discount is computed by the backend in the cart). Editorial
 * content (hero, sections, banners) therefore stays in `homepage.json` /
 * `promotions.json` — it acts as a static CMS, NOT as catalog data.
 *
 * References from this content to the catalog (section collections, campaign products) are
 * written with demo catalog IDs, so we translate them through
 * public, stable `handle`s to Medusa collections and products. Products,
 * prices and stock come only from Medusa — the demo catalog is not used.
 * A missing Medusa counterpart is not replaced with demo data: the
 * ID from the content stays, unknown to the catalog, so the home page skips the
 * collection section and a campaign without any product (stage 16 — a fresh store).
 */

export interface CatalogReferences {
  /** Collection ID in the content → handle. */
  collectionHandles: ReadonlyMap<string, string>;
  /** Product ID in the content → handle. */
  productHandles: ReadonlyMap<string, string>;
}

export interface MedusaMerchandisingInput {
  catalog: CatalogSource;
  content?: MerchandisingSource;
  references?: CatalogReferences;
}

function readHandleMap(raw: unknown, key: string, file: string): Map<string, string> {
  return new Map(
    readListEnvelope(raw, key, file).map((item, index) => {
      const object = asObject(item, `${file}[${index}]`);
      return [readString(object, "id", `${file}[${index}]`), readString(object, "handle", `${file}[${index}]`)] as const;
    }),
  );
}

let defaultReferences: CatalogReferences | null = null;
function getDefaultReferences(): CatalogReferences {
  defaultReferences ??= {
    collectionHandles: readHandleMap(collectionsJson, "collections", "collections.json"),
    productHandles: readHandleMap(productsJson, "products", "products.json"),
  };
  return defaultReferences;
}

export function createMedusaMerchandisingSource(input: MedusaMerchandisingInput): MerchandisingSource {
  const content = input.content ?? createMockMerchandisingSource();
  const references = () => input.references ?? getDefaultReferences();

  async function resolveCollectionId(id: string): Promise<string> {
    const handle = references().collectionHandles.get(id);
    if (!handle) return id;
    try {
      return (await input.catalog.getCollectionByHandle(handle)).id;
    } catch (error) {
      // No collection in Medusa: we keep the ID — the home page will skip the section (not_found).
      if (isStoreError(error) && error.code === "not_found") {
        console.warn(`[store] homepage collection "${handle}" does not exist in Medusa`);
        return id;
      }
      throw error;
    }
  }

  return {
    async getHomepageContent(): Promise<HomepageContent> {
      const homepage = await content.getHomepageContent();
      const sections = await Promise.all(
        homepage.sections.map(async (section) =>
          section.type === "product_collection"
            ? { ...section, collectionId: await resolveCollectionId(section.collectionId) }
            : section,
        ),
      );
      return { ...homepage, sections };
    },

    async listPromotions(): Promise<Promotion[]> {
      const promotions = await content.listPromotions();
      if (!promotions.some((promotion) => promotion.productIds.length > 0)) return promotions;

      const { products } = await input.catalog.listProducts();
      const idByHandle = new Map(products.map((product) => [product.handle, product.id]));
      return promotions.map((promotion) => ({
        ...promotion,
        // An unresolved product stays under the ID from the content: the catalog will not find it (log entry),
        // and a campaign without any existing product is skipped — instead of pretending to be a campaign without products.
        productIds: promotion.productIds.map((id) => {
          const handle = references().productHandles.get(id);
          return (handle ? idByHandle.get(handle) : undefined) ?? id;
        }),
      }));
    },
  };
}
