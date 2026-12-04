import { readProductCustomizer } from "../../customizer";
import { isColorOption, isCustomColorValue, isCustomVariant } from "../../custom-variant";
import { StoreError } from "../../errors";
import { createMoney, getPriceRange, toMinorUnits } from "../../money";
import type {
  Availability,
  Money,
  Price,
  Product,
  ProductCategory,
  ProductCategoryRef,
  ProductCollection,
  ProductImage,
  ProductOption,
  ProductVariant,
  ProductVariantOptionValue,
  SeoMetadata,
} from "../../types";
import {
  asObject,
  readArray,
  readOptionalArray,
  readOptionalBoolean,
  readOptionalInteger,
  readOptionalNumber,
  readOptionalObject,
  readOptionalString,
  readString,
  type JsonObject,
} from "../../validation";

/**
 * Mapping of objects in the Medusa Store API v2 shape (`/store/products`,
 * `/store/product-categories`, `/store/collections`) to domain types.
 *
 * Used by the mock adapter (the mocks imitate Store API responses) and eventually
 * by the Medusa adapter — a single implementation of mapping and validation.
 *
 * Amounts in Medusa v2 (and in the mocks) are in the major units of the currency
 * (e.g. 429 = 429.00 PLN) — here we convert them to the smallest unit.
 */

/** At or below this threshold a variant has the `low_stock` status. */
export const LOW_STOCK_THRESHOLD = 3;

/** Images sorted by `rank`; the number in `alt` matches the display order. */
function mapImages(rawImages: readonly unknown[], productTitle: string, path: string): ProductImage[] {
  const parsed = rawImages.map((raw, index) => {
    const itemPath = `${path}[${index}]`;
    const image = asObject(raw, itemPath);
    const metadata = readOptionalObject(image, "metadata", itemPath);
    const metadataPath = `${itemPath}.metadata`;
    const width = metadata ? readOptionalInteger(metadata, "width", metadataPath) : null;
    const height = metadata ? readOptionalInteger(metadata, "height", metadataPath) : null;
    const hasSize = width !== null && height !== null && width > 0 && height > 0;
    return {
      id: readString(image, "id", itemPath),
      url: readString(image, "url", itemPath),
      rank: readOptionalInteger(image, "rank", itemPath) ?? index,
      alt: metadata ? readOptionalString(metadata, "alt", metadataPath) : null,
      // Dimensions only as a pair — half-present data is treated as absent.
      width: hasSize ? width : null,
      height: hasSize ? height : null,
    };
  });
  const total = parsed.length;
  return parsed
    .sort((a, b) => a.rank - b.rank)
    .map((image, index) => ({
      ...image,
      alt: image.alt?.trim() || (total > 1 ? `${productTitle}, view ${index + 1} of ${total}` : productTitle),
    }));
}

function mapOption(raw: unknown, path: string): ProductOption {
  const option = asObject(raw, path);
  const values = readOptionalArray(option, "values", path).map((value, index) => {
    // The Store API returns values as { value } objects, the mocks — as strings.
    if (typeof value === "string") return value;
    return readString(asObject(value, `${path}.values[${index}]`), "value", `${path}.values[${index}]`);
  });
  return { id: readString(option, "id", path), title: readString(option, "title", path), values };
}

function mapPrice(raw: JsonObject | null, path: string): Price | null {
  if (raw === null) return null;
  const currencyCode = readString(raw, "currency_code", path);
  const calculated = readOptionalNumber(raw, "calculated_amount", path);
  if (calculated === null) return null;

  const amount = createMoney(toMinorUnits(calculated, currencyCode), currencyCode);
  const originalRaw = readOptionalNumber(raw, "original_amount", path);
  const original: Money | null =
    originalRaw === null ? null : createMoney(toMinorUnits(originalRaw, currencyCode), currencyCode);

  return {
    amount,
    originalAmount: original !== null && original.amount > amount.amount ? original : null,
  };
}

function resolveAvailability(variant: JsonObject, path: string): Availability {
  const manageInventory = readOptionalBoolean(variant, "manage_inventory", path);
  const allowBackorder = readOptionalBoolean(variant, "allow_backorder", path);
  if (manageInventory === false || allowBackorder === true) return "in_stock";

  const quantity = readOptionalInteger(variant, "inventory_quantity", path);
  if (quantity === null) return "unknown";
  if (quantity <= 0) return "out_of_stock";
  if (quantity <= LOW_STOCK_THRESHOLD) return "low_stock";
  return "in_stock";
}

function mapVariant(raw: unknown, options: readonly ProductOption[], path: string): ProductVariant {
  const variant = asObject(raw, path);
  const optionValues: ProductVariantOptionValue[] = readOptionalArray(variant, "options", path).map(
    (value, index) => {
      const itemPath = `${path}.options[${index}]`;
      const item = asObject(value, itemPath);
      const optionId = readString(item, "option_id", itemPath);
      const option = options.find((candidate) => candidate.id === optionId);
      if (!option) {
        throw new StoreError("invalid_data", `Invalid data at "${itemPath}": unknown option "${optionId}"`);
      }
      return { optionId, optionTitle: option.title, value: readString(item, "value", itemPath) };
    },
  );

  return {
    id: readString(variant, "id", path),
    title: readString(variant, "title", path),
    sku: readOptionalString(variant, "sku", path),
    options: optionValues,
    price: mapPrice(readOptionalObject(variant, "calculated_price", path), `${path}.calculated_price`),
    availability: resolveAvailability(variant, path),
  };
}

function mapCategoryRef(raw: unknown, path: string): ProductCategoryRef | null {
  const category = asObject(raw, path);
  // Inactive / internal categories are not presented in the storefront.
  if (readOptionalBoolean(category, "is_active", path) === false) return null;
  if (readOptionalBoolean(category, "is_internal", path) === true) return null;
  return {
    id: readString(category, "id", path),
    name: readString(category, "name", path),
    handle: readString(category, "handle", path),
  };
}

/**
 * `metadata` is editable in the Medusa dashboard and not validated by the backend.
 * Invalid 3D field values must not disable the product page: the product then loses
 * only the 3D view / customizer, and the reason goes to the server log.
 */
function warnMetadata(path: string, message: string): void {
  console.warn(`[store] ${path}: ${message}`);
}

function readModel3dUrl(metadata: JsonObject | null, path: string): string | null {
  const value = metadata?.["model_3d"];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    warnMetadata(`${path}.metadata.model_3d`, "expected a string — the 3D view is disabled for this product");
    return null;
  }
  const url = value.trim();
  return url.length > 0 ? url : null;
}

function readSeoText(metadata: JsonObject | null, key: string, path: string): string | null {
  const value = metadata?.[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    warnMetadata(`${path}.metadata.${key}`, "expected a string — the page uses generated SEO text");
    return null;
  }
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 0 ? text : null;
}

/** SEO overrides from `metadata` (product, category, collection) — an invalid value does not break the page. */
export function readSeoMetadata(metadata: JsonObject | null, path: string): SeoMetadata {
  return { title: readSeoText(metadata, "seo_title", path), description: readSeoText(metadata, "seo_description", path) };
}

export function mapStoreApiProduct(raw: unknown, path = "product"): Product {
  const product = asObject(raw, path);
  const id = readString(product, "id", path);
  const productPath = `${path}[${id}]`;
  const title = readString(product, "title", productPath);

  const images = mapImages(readOptionalArray(product, "images", productPath), title, `${productPath}.images`);

  const thumbnailUrl = readOptionalString(product, "thumbnail", productPath);
  const thumbnail: ProductImage | null =
    thumbnailUrl === null
      ? (images[0] ?? null)
      : (images.find((image) => image.url === thumbnailUrl) ?? {
          id: `${id}_thumbnail`,
          url: thumbnailUrl,
          alt: title,
          rank: -1,
          width: null,
          height: null,
        });

  const rawOptions = readOptionalArray(product, "options", productPath).map((option, index) =>
    mapOption(option, `${productPath}.options[${index}]`),
  );
  const allVariants = readOptionalArray(product, "variants", productPath).map((variant, index) =>
    mapVariant(variant, rawOptions, `${productPath}.variants[${index}]`),
  );
  // Stage 19: the “Custom” color is not a regular colorway — only for customizer designs.
  const variants = allVariants.filter((variant) => !isCustomVariant(variant));
  const customVariants = allVariants.filter(isCustomVariant);
  const options = rawOptions.map((option) =>
    isColorOption(option) ? { ...option, values: option.values.filter((value) => !isCustomColorValue(value)) } : option,
  );
  const categories = readOptionalArray(product, "categories", productPath)
    .map((category, index) => mapCategoryRef(category, `${productPath}.categories[${index}]`))
    .filter((category): category is ProductCategoryRef => category !== null);

  const metadata = readOptionalObject(product, "metadata", productPath);
  const prices = variants.flatMap((variant) => (variant.price ? [variant.price.amount] : []));
  const model3dUrl = readModel3dUrl(metadata, productPath);
  const customizer = readProductCustomizer(metadata, `${productPath}.metadata`);
  if (customizer.warning) warnMetadata(`${productPath}.metadata.customizer`, `ignored — ${customizer.warning}`);

  return {
    id,
    handle: readString(product, "handle", productPath),
    title,
    subtitle: readOptionalString(product, "subtitle", productPath),
    description: readOptionalString(product, "description", productPath),
    thumbnail,
    images,
    options,
    variants,
    customVariants,
    categories,
    collectionId: readOptionalString(product, "collection_id", productPath),
    brand: metadata ? readOptionalString(metadata, "brand", `${productPath}.metadata`) : null,
    // No `metadata.customizer` → default palette (stage 16); invalid → no customizer.
    // Ultimately the model decides: without recognized zones the page shows only the 3D preview.
    customizable: model3dUrl !== null && customizer.warning === null,
    model3dUrl,
    customizer: customizer.customizer,
    priceRange: getPriceRange(prices),
    seo: readSeoMetadata(metadata, productPath),
  };
}

/** Category image URL: remote `http(s)://` or a project file `/images/...`. */
const CATEGORY_IMAGE_PATTERN = /^(?:https?:\/\/|\/images\/)\S+$/i;

function readCategoryImage(metadata: JsonObject | null, id: string, name: string, path: string): ProductImage | null {
  const value = metadata?.["image"];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !CATEGORY_IMAGE_PATTERN.test(value.trim())) {
    warnMetadata(`${path}.metadata.image`, "expected an image URL (https://… or /images/…) — the tile uses a product photo");
    return null;
  }
  const alt = typeof metadata?.["image_alt"] === "string" ? metadata["image_alt"].trim() : "";
  return { id: `${id}_image`, url: value.trim(), alt: alt.length > 0 ? alt : name, rank: 0, width: null, height: null };
}

export function mapStoreApiCategory(raw: unknown, path = "category"): ProductCategory {
  const category = asObject(raw, path);
  const id = readString(category, "id", path);
  const name = readString(category, "name", path);
  const metadata = readOptionalObject(category, "metadata", path);
  return {
    id,
    name,
    handle: readString(category, "handle", path),
    description: readOptionalString(category, "description", path),
    rank: readOptionalInteger(category, "rank", path) ?? 0,
    parentCategoryId: readOptionalString(category, "parent_category_id", path),
    image: readCategoryImage(metadata, id, name, path),
    seo: readSeoMetadata(metadata, path),
  };
}

/** Whether the category is public (active and not internal). */
export function isPublicCategory(raw: unknown, path = "category"): boolean {
  const category = asObject(raw, path);
  return (
    readOptionalBoolean(category, "is_active", path) !== false &&
    readOptionalBoolean(category, "is_internal", path) !== true
  );
}

export function mapStoreApiCollection(raw: unknown, path = "collection"): ProductCollection {
  const collection = asObject(raw, path);
  const metadata = readOptionalObject(collection, "metadata", path);
  return {
    id: readString(collection, "id", path),
    handle: readString(collection, "handle", path),
    title: readString(collection, "title", path),
    description: metadata ? readOptionalString(metadata, "description", `${path}.metadata`) : null,
    seo: readSeoMetadata(metadata, path),
  };
}

/** Reading a list from the response envelope of the Store API, e.g. `{ products: [...], count }`. */
export function readListEnvelope(raw: unknown, key: string, path: string): unknown[] {
  return readArray(asObject(raw, path), key, path);
}

