import { toDecimalString } from "@/lib/store/money";
import { getProductVariantHref } from "@/lib/store/product";
import type { Availability, Product } from "@/lib/store/types";
import { firstText, summarize, type JsonLd, type JsonLdValue, type MetaProperty } from "./core";

/**
 * Product page SEO from source data (Medusa / mock): title and description (with the
 * `metadata.seo_*` override), Open Graph `product:*` meta and Product/Offer structured data.
 * Prices and availability come only from product data — in medusa mode from the backend.
 */

export function getProductTitle(product: Product): string {
  return product.seo.title ?? product.title;
}

export function getProductDescription(product: Product, siteName: string): string {
  const text = firstText(product.seo.description, product.description, product.subtitle);
  if (text) return summarize(text);
  const category = product.categories[0]?.name;
  return summarize(`Shop ${product.title}${category ? ` — ${category}` : ""} at ${siteName}.`);
}

const SCHEMA_AVAILABILITY: Record<Availability, string | null> = {
  in_stock: "https://schema.org/InStock",
  low_stock: "https://schema.org/LimitedAvailability",
  out_of_stock: "https://schema.org/OutOfStock",
  // No stock state in the source — better to omit the field than to declare availability we do not know.
  unknown: null,
};

/** Availability of the product as a whole: available if any variant can be bought. */
export function getProductAvailability(product: Product): Availability {
  const values = product.variants.map((variant) => variant.availability);
  if (values.some((value) => value === "in_stock")) return "in_stock";
  if (values.some((value) => value === "low_stock")) return "low_stock";
  if (values.length > 0 && values.every((value) => value === "out_of_stock")) return "out_of_stock";
  return "unknown";
}

/** Open Graph `product:*` meta (“from” prices, availability, brand). */
export function productOpenGraphMeta(product: Product): MetaProperty[] {
  const meta: MetaProperty[] = [];
  if (product.priceRange) {
    meta.push({ property: "product:price:amount", content: toDecimalString(product.priceRange.min) });
    meta.push({ property: "product:price:currency", content: product.priceRange.min.currencyCode.toUpperCase() });
  }
  const availability = getProductAvailability(product);
  if (availability !== "unknown") {
    meta.push({ property: "product:availability", content: availability === "out_of_stock" ? "out of stock" : "in stock" });
  }
  meta.push({ property: "product:condition", content: "new" });
  if (product.brand) meta.push({ property: "product:brand", content: product.brand });
  return meta;
}

export interface ProductJsonLdInput {
  product: Product;
  siteName: string;
  /** Absolute canonical URL of the product page. */
  url: string;
  /** Absolute image URLs (the first one is the main one). */
  images: readonly string[];
  /** Converting a path to an absolute URL (variant URLs in offers). */
  toAbsolute: (path: string) => string;
}

export function productJsonLd(input: ProductJsonLdInput): JsonLd {
  const { product, url } = input;
  const offers: JsonLdValue[] = product.variants.flatMap((variant) => {
    if (!variant.price) return [];
    const availability = SCHEMA_AVAILABILITY[variant.availability];
    return [
      {
        "@type": "Offer",
        url: input.toAbsolute(getProductVariantHref(product, variant.id)),
        price: toDecimalString(variant.price.amount),
        priceCurrency: variant.price.amount.currencyCode.toUpperCase(),
        itemCondition: "https://schema.org/NewCondition",
        ...(availability ? { availability } : {}),
        ...(variant.sku ? { sku: variant.sku } : {}),
        // Variant (e.g. color / size) — a readable offer name.
        ...(product.variants.length > 1 ? { name: `${product.title} — ${variant.title}` } : {}),
      },
    ];
  });
  const single = product.variants.length === 1 ? product.variants[0] : undefined;

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#product`,
    name: product.title,
    url,
    description: getProductDescription(product, input.siteName),
    ...(input.images.length > 0 ? { image: [...input.images] } : {}),
    ...(single?.sku ? { sku: single.sku } : {}),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(product.categories[0] ? { category: product.categories[0].name } : {}),
    ...(offers.length > 0 ? { offers } : {}),
  };
}
