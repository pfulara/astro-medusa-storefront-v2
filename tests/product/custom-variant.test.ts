import { describe, expect, it } from "vitest";
import { buildCartView } from "@/lib/cart/view";
import {
  customizedVariantTitle,
  getCustomizedOptionStates,
  normalizeCustomizedSelection,
  resolveCustomizedVariant,
} from "@/lib/product/customized-selection";
import { buildPurchaseData } from "@/lib/product/purchase-data";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { mapStoreApiProduct } from "@/lib/store/adapters/shared/store-api";
import { isCustomColorValue } from "@/lib/store/custom-variant";
import type { Availability, Cart, CartLineItem } from "@/lib/store/types";
import type { SelectableProduct, SelectableVariant } from "@/lib/store/variant-selection";

/** Stage 19: the “Custom” variant — separate design variants with their own price and stock. */

function variant(id: string, color: string, size: string, availability: Availability = "in_stock"): SelectableVariant {
  return { id, availability, options: [{ optionId: "color", value: color }, { optionId: "size", value: size }] };
}

const sneaker: SelectableProduct = {
  options: [
    { id: "color", title: "Color", values: ["Black"] },
    { id: "size", title: "Size", values: ["40", "41", "42"] },
  ],
  variants: [variant("black-40", "Black", "40"), variant("black-41", "Black", "41"), variant("black-42", "Black", "42")],
  customVariants: [variant("custom-40", "Custom", "40"), variant("custom-41", "Custom", "41", "out_of_stock")],
};

describe("mapStoreApiProduct — separating Custom variants", () => {
  const raw = {
    id: "prod_1",
    handle: "runner",
    title: "Runner",
    options: [
      { id: "opt_color", title: "Color", values: [{ value: "Black" }, { value: "Custom" }] },
      { id: "opt_size", title: "Size", values: [{ value: "41" }] },
    ],
    variants: [
      {
        id: "v_black_41",
        title: "Black / 41",
        manage_inventory: true,
        inventory_quantity: 4,
        options: [{ option_id: "opt_color", value: "Black" }, { option_id: "opt_size", value: "41" }],
        calculated_price: { currency_code: "eur", calculated_amount: 100 },
      },
      {
        id: "v_custom_41",
        title: "Custom / 41",
        manage_inventory: false,
        options: [{ option_id: "opt_color", value: "Custom" }, { option_id: "opt_size", value: "41" }],
        calculated_price: { currency_code: "eur", calculated_amount: 130 },
      },
    ],
  };

  it("Custom is excluded from regular variants, the color option and the price range", () => {
    const product = mapStoreApiProduct(raw);
    expect(product.variants.map((item) => item.id)).toEqual(["v_black_41"]);
    expect(product.customVariants.map((item) => item.id)).toEqual(["v_custom_41"]);
    expect(product.customVariants[0]?.availability).toBe("in_stock");
    expect(product.options.find((option) => option.title === "Color")?.values).toEqual(["Black"]);
    expect(product.priceRange).toEqual({ min: { amount: 10000, currencyCode: "eur" }, max: { amount: 10000, currencyCode: "eur" } });
  });

  it.each([["Custom", true], [" custom ", true], ["Customized", false], ["Black", false]])("isCustomColorValue(%j) → %s", (value, expected) => {
    expect(isCustomColorValue(value)).toBe(expected);
  });
});

describe("“Customized” selection with Custom variants", () => {
  it("Custom variant in the selected size (not the base variant)", () => {
    expect(resolveCustomizedVariant(sneaker, { size: "40" }, "color", "Black")).toEqual({ status: "ok", variant: sneaker.customVariants?.[0] });
  });

  it("state from the Custom variant: sold-out Custom → unavailable, despite an available base variant", () => {
    expect(resolveCustomizedVariant(sneaker, { size: "41" }, "color", "Black")).toMatchObject({ status: "unavailable", variant: { id: "custom-41" } });
  });

  it("size without a Custom variant → invalid selection; size availability computed from Custom variants", () => {
    expect(resolveCustomizedVariant(sneaker, { size: "42" }, "color", null)).toEqual({ status: "invalid" });
    const size = getCustomizedOptionStates(sneaker, { size: "40" }, "color").find((state) => state.optionId === "size");
    expect(size?.values.map((value) => [value.value, value.status])).toEqual([
      ["40", "available"],
      ["41", "sold_out"],
      ["42", "not_offered"],
    ]);
    expect(normalizeCustomizedSelection(sneaker, { size: "42" }, "color")).toEqual({});
  });

  it("product without Custom variants → base variant (behavior from before stage 19)", () => {
    const plain = { options: sneaker.options, variants: sneaker.variants };
    expect(resolveCustomizedVariant(plain, { size: "42" }, "color", "Black")).toMatchObject({ status: "ok", variant: { id: "black-42" } });
  });
});

describe("mock data and purchase panel", () => {
  it("12 customizable models have Custom variants in every size, model price + 130 PLN, no limit", async () => {
    const products = (await createMockCatalogSource().listProducts({ limit: 100 })).products.filter((product) => product.customizer);
    expect(products).toHaveLength(12);
    for (const product of products) {
      const sizes = product.options.find((option) => option.title === "Size")?.values ?? [];
      expect(product.customVariants.map((item) => item.options.find((option) => option.optionTitle === "Size")?.value)).toEqual(sizes);
      const base = product.priceRange?.min.amount ?? 0;
      for (const custom of product.customVariants) {
        expect(custom.price?.amount.amount).toBe(base + 13000);
        expect(custom.availability).toBe("in_stock");
      }
    }
  });

  it("purchase panel: Custom only in customVariants, with a price", async () => {
    const product = await createMockCatalogSource().getProductByHandle("urban-runner");
    const data = buildPurchaseData(product, "en");
    expect(data.variants.some((item) => item.id.includes("_custom_"))).toBe(false);
    expect(data.customVariants[0]?.price?.amount).toMatch(/559\.00/);
    expect(data.fallbackPrice?.amount).toMatch(/429\.00/);
  });
});

describe("line item label with a design without split options (Medusa)", () => {
  it.each([["Custom / EU 41", "Customized / EU 41"], ["Grape / Teal / EU 41", "Grape / Teal / EU 41"]])("%j → %j", (title, expected) => {
    expect(customizedVariantTitle(title)).toBe(expected);
  });

  it("buildCartView: title of a Custom variant with a design → “Customized”", async () => {
    const money = (amount: number) => ({ amount, currencyCode: "eur" });
    const line: CartLineItem = {
      id: "line_1",
      productId: "prod_1",
      productHandle: "runner",
      productTitle: "Runner",
      variantId: "v_custom_41",
      variantTitle: "Custom / EU 41",
      options: [],
      thumbnail: null,
      quantity: 1,
      maxQuantity: 10,
      unitPrice: money(13000),
      total: money(13000),
      design: {
        designId: "d_abc",
        design: { version: 1, productId: "prod_1", modelSrc: "/m.glb", modelVersion: 1, zones: { upper: "#FF0000" }, presetId: null, designId: "d_abc" },
        swatches: [{ zone: "upper", hex: "#FF0000", name: "Red" }],
      },
    };
    const cart: Cart = { id: "c", currencyCode: "eur", items: [line], itemCount: 1, subtotal: money(13000), total: money(13000) };
    expect((await buildCartView(cart, "en", async () => null)).items[0]?.variantLabel).toBe("Customized / EU 41");
  });
});
