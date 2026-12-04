import categoriesJson from "@/data/mock/categories.json";
import collectionsJson from "@/data/mock/collections.json";
import productsJson from "@/data/mock/products.json";
import type { CatalogSource } from "../../contracts";
import { StoreError } from "../../errors";
import type {
  CatalogQuery,
  CatalogResult,
  Product,
  ProductCategory,
  ProductCollection,
  ProductList,
  ProductQuery,
} from "../../types";
import { asObject, readOptionalObject, readOptionalString, readStringArray } from "../../validation";
import {
  isPublicCategory,
  mapStoreApiCategory,
  mapStoreApiCollection,
  mapStoreApiProduct,
  readListEnvelope,
} from "../shared/store-api";
import { type CatalogData, findCollection, listCatalogProducts, searchCatalogData } from "../shared/catalog-data";
import { clone } from "./utils";

/**
 * Catalog in mock mode — local JSON files in the Store API shape.
 *
 * Collection membership comes from `collection.metadata.product_ids`
 * (a curated, ordered list). The Medusa adapter uses the same convention
 * (`metadata.product_ids`), and without it — the native `product.collection_id`.
 */

export interface MockCatalogInput {
  products: unknown;
  categories: unknown;
  collections: unknown;
}

const defaultInput: MockCatalogInput = {
  products: productsJson,
  categories: categoriesJson,
  collections: collectionsJson,
};

function parseCatalog(input: MockCatalogInput): CatalogData {
  // The Store API returns only published products — the mock keeps this semantic
  // (a missing `status` field is treated as a published product).
  const products = readListEnvelope(input.products, "products", "products.json")
    .filter((raw, index) => {
      const status = readOptionalString(asObject(raw, `products[${index}]`), "status", `products[${index}]`);
      return status === null || status === "published";
    })
    .map((raw, index) => mapStoreApiProduct(raw, `products[${index}]`));

  const categories = readListEnvelope(input.categories, "product_categories", "categories.json")
    .filter((raw, index) => isPublicCategory(raw, `product_categories[${index}]`))
    .map((raw, index) => mapStoreApiCategory(raw, `product_categories[${index}]`))
    .sort((a, b) => a.rank - b.rank);

  const rawCollections = readListEnvelope(input.collections, "collections", "collections.json");
  const collections = rawCollections.map((raw, index) => mapStoreApiCollection(raw, `collections[${index}]`));

  const collectionProductIds = new Map<string, readonly string[]>();
  rawCollections.forEach((raw, index) => {
    const path = `collections[${index}]`;
    const metadata = readOptionalObject(asObject(raw, path), "metadata", path);
    const ids = metadata ? readStringArray(metadata, "product_ids", `${path}.metadata`) : [];
    const collection = collections[index];
    if (collection) collectionProductIds.set(collection.id, ids);
  });

  return { products, categories, collections, collectionProductIds };
}

export function createMockCatalogSource(input: MockCatalogInput = defaultInput): CatalogSource {
  let cache: CatalogData | null = null;

  // Parsing on first use; a data error is reported on every call
  // (we do not memoize an “empty” result after an error).
  function data(): CatalogData {
    cache ??= parseCatalog(input);
    return cache;
  }

  return {
    async listProducts(query: ProductQuery = {}): Promise<ProductList> {
      return clone(listCatalogProducts(data(), query));
    },

    async getProductByHandle(handle: string): Promise<Product> {
      const product = data().products.find((candidate) => candidate.handle === handle);
      if (!product) throw new StoreError("not_found", `Product with handle "${handle}" not found`);
      return clone(product);
    },

    async listCategories(): Promise<ProductCategory[]> {
      return clone(data().categories);
    },

    async listCollections(): Promise<ProductCollection[]> {
      return clone(data().collections);
    },

    async getCollectionById(id: string): Promise<ProductCollection> {
      return clone(findCollection(data(), "id", id));
    },

    async getCollectionByHandle(handle: string): Promise<ProductCollection> {
      return clone(findCollection(data(), "handle", handle));
    },

    async searchCatalog(query: CatalogQuery): Promise<CatalogResult> {
      return clone(searchCatalogData(data(), query));
    },
  };
}
