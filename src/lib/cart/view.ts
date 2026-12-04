import { CUSTOMIZED_LABEL, customizedVariantTitle, isColorOptionTitle } from "@/lib/product/customized-selection";
import { formatMoney } from "@/lib/store/money";
import { getProductVariantHref } from "@/lib/store/product";
import type { Cart, CartLineItem, CartLineItemOption, CartNotice, ProductImage } from "@/lib/store/types";
import { ZONE_LABELS } from "@/lib/three/design-schema";

/**
 * Cart view sent to the browser: amounts formatted on the server
 * (`formatMoney`), ready image URLs and labels. The client computes nothing —
 * it only inserts the texts into templates.
 */

export interface CartImageView {
  src: string;
  srcset: string | null;
  alt: string;
}

export interface CartDesignSwatchView {
  label: string;
  hex: string;
  name: string | null;
}

export interface CartLineView {
  id: string;
  productTitle: string;
  /** E.g. “Color: Black · Size: 42” (with a custom design “Color: Customized · Size: 42”); `null` when the product has no options. */
  variantLabel: string | null;
  href: string | null;
  image: CartImageView | null;
  quantity: number;
  maxQuantity: number;
  unitPrice: string;
  total: string;
  design: { designId: string; swatches: CartDesignSwatchView[] } | null;
}

export interface CartView {
  itemCount: number;
  items: CartLineView[];
  subtotal: string | null;
  total: string | null;
}

export type ImageResolver = (image: ProductImage) => Promise<CartImageView | null>;

function variantLabel(item: CartLineItem): string | null {
  if (item.options.length > 0) {
    // A custom design replaces the base variant color (the “Customized” choice on the product page).
    const value = (option: CartLineItemOption) => (item.design && isColorOptionTitle(option.title) ? CUSTOMIZED_LABEL : option.value);
    return item.options.map((option) => `${option.title}: ${value(option)}`).join(" · ");
  }
  // Medusa's default variant is titled “Default variant” — it carries no information.
  if (!item.variantTitle || /^default/i.test(item.variantTitle)) return null;
  // Medusa does not return split line item options: “Custom / EU 41” with a design → “Customized / EU 41”.
  return item.design ? customizedVariantTitle(item.variantTitle) : item.variantTitle;
}

export async function buildCartView(cart: Cart, locale: string, resolveImage: ImageResolver): Promise<CartView> {
  const items = await Promise.all(
    cart.items.map(async (item): Promise<CartLineView> => ({
      id: item.id,
      productTitle: item.productTitle,
      variantLabel: variantLabel(item),
      href: item.productHandle ? getProductVariantHref({ handle: item.productHandle }, item.variantId) : null,
      image: item.thumbnail ? await resolveImage(item.thumbnail) : null,
      quantity: item.quantity,
      maxQuantity: item.maxQuantity,
      unitPrice: formatMoney(item.unitPrice, locale),
      total: formatMoney(item.total, locale),
      design: item.design
        ? {
            designId: item.design.designId,
            swatches: item.design.swatches.map((swatch) => ({
              label: ZONE_LABELS[swatch.zone],
              hex: swatch.hex,
              name: swatch.name,
            })),
          }
        : null,
    })),
  );
  return {
    itemCount: cart.itemCount,
    items,
    subtotal: cart.subtotal ? formatMoney(cart.subtotal, locale) : null,
    total: cart.total ? formatMoney(cart.total, locale) : null,
  };
}

export type { CartNotice };
