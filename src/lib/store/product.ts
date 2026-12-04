import type { Availability, Product, ProductImage } from "./types";

/** Pure presentation helpers on domain types — no dependency on the data source. */

const COLOR_OPTION_TITLES = new Set(["color", "colour"]);

/** Color option values (e.g. ["Black", "White"]) or an empty list when the product has none. */
export function getColorValues(product: Product): string[] {
  const option = product.options.find((candidate) => COLOR_OPTION_TITLES.has(candidate.title.trim().toLowerCase()));
  return option ? [...option.values] : [];
}

/** A product is sold out when it has variants and every one of them is unavailable. */
export function isSoldOut(product: Product): boolean {
  return product.variants.length > 0 && product.variants.every((variant) => variant.availability === "out_of_stock");
}

/** Second image for the hover effect — different from the thumbnail; `null` when there is none. */
export function getSecondaryImage(product: Product): ProductImage | null {
  const primaryUrl = product.thumbnail?.url;
  return product.images.find((image) => image.url !== primaryUrl) ?? null;
}

/**
 * Canonical product page URL (stage 06). A single place that builds product
 * URLs, so a route scheme change does not require editing components.
 */
export function getProductHref(product: Pick<Product, "handle">): string {
  return `/products/${encodeURIComponent(product.handle)}`;
}

export function getCategoryHref(category: { handle: string }): string {
  return `/explore?category=${encodeURIComponent(category.handle)}`;
}

/** Product page URL with the selected variant (a shareable link). */
export function getProductVariantHref(product: Pick<Product, "handle">, variantId: string): string {
  return `${getProductHref(product)}?variant=${encodeURIComponent(variantId)}`;
}

/**
 * 3D customizer CTA only for a product with a model. The `customizable` flag alone
 * is not enough — without a GLB model (the stage 07 pipeline) the customizer has nothing to show.
 */
export function canOpenCustomizer(product: Pick<Product, "customizable" | "model3dUrl">): boolean {
  return product.customizable && product.model3dUrl !== null;
}

/**
 * Availability label. Informational — displaying the state does not reserve stock,
 * so the texts promise neither a reservation nor a date.
 */
export function getAvailabilityLabel(availability: Availability): string {
  switch (availability) {
    case "in_stock":
      return "In stock";
    case "low_stock":
      return "Only a few left";
    case "out_of_stock":
      return "Out of stock";
    case "unknown":
      return "Availability to be confirmed";
  }
}
