import { describe, expect, it, vi } from "vitest";
import { mapStoreApiCategory, mapStoreApiCollection, mapStoreApiProduct } from "@/lib/store/adapters/shared/store-api";
import { StoreError } from "@/lib/store/errors";

/** Sample product shaped like a Medusa Store API v2 response (`GET /store/products`). */
function storeApiProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: "prod_01",
    title: "Test Runner",
    subtitle: null,
    handle: "test-runner",
    description: "A runner.",
    thumbnail: "https://cdn.example.com/b.jpg",
    images: [
      { id: "img_b", url: "https://cdn.example.com/b.jpg", rank: 1 },
      { id: "img_a", url: "https://cdn.example.com/a.jpg", rank: 0 },
    ],
    // The Store API returns option values as objects.
    options: [{ id: "opt_size", title: "Size", values: [{ id: "v40", value: "40" }, { id: "v41", value: "41" }] }],
    variants: [
      {
        id: "var_40",
        title: "40",
        sku: "TR-40",
        manage_inventory: true,
        allow_backorder: false,
        inventory_quantity: 2,
        options: [{ id: "ov40", value: "40", option_id: "opt_size" }],
        calculated_price: { currency_code: "pln", calculated_amount: 399.99, original_amount: 499.99 },
      },
      {
        id: "var_41",
        title: "41",
        sku: null,
        manage_inventory: true,
        allow_backorder: false,
        inventory_quantity: 0,
        options: [{ id: "ov41", value: "41", option_id: "opt_size" }],
        calculated_price: { currency_code: "pln", calculated_amount: 429, original_amount: 429 },
      },
    ],
    categories: [
      { id: "pcat_a", name: "Running", handle: "running", is_active: true, is_internal: false },
      { id: "pcat_hidden", name: "Internal", handle: "internal", is_active: true, is_internal: true },
    ],
    collection_id: null,
    metadata: { brand: "FORME", model_3d: null },
    ...overrides,
  };
}

describe("mapStoreApiProduct", () => {
  it("maps a Store API product to the domain type", () => {
    const product = mapStoreApiProduct(storeApiProduct());

    expect(product.id).toBe("prod_01");
    expect(product.subtitle).toBeNull();
    expect(product.images.map((image) => image.id)).toEqual(["img_a", "img_b"]);
    expect(product.thumbnail?.id).toBe("img_b");
    expect(product.images[0]?.alt).toBe("Test Runner, view 1 of 2");
    expect(product.options[0]?.values).toEqual(["40", "41"]);
    expect(product.variants[0]?.options[0]).toEqual({ optionId: "opt_size", optionTitle: "Size", value: "40" });
    expect(product.categories).toEqual([{ id: "pcat_a", name: "Running", handle: "running" }]);
    expect(product.brand).toBe("FORME");
    expect(product.customizable).toBe(false);
    expect(product.model3dUrl).toBeNull();
    expect(product.customizer).toBeNull();
    expect(product.collectionId).toBeNull();
  });

  it("converts prices to the smallest unit and detects a discount", () => {
    const [onSale, regular] = mapStoreApiProduct(storeApiProduct()).variants;
    expect(onSale?.price).toEqual({
      amount: { amount: 39999, currencyCode: "pln" },
      originalAmount: { amount: 49999, currencyCode: "pln" },
    });
    expect(regular?.price).toEqual({ amount: { amount: 42900, currencyCode: "pln" }, originalAmount: null });
    expect(mapStoreApiProduct(storeApiProduct()).priceRange).toEqual({
      min: { amount: 39999, currencyCode: "pln" },
      max: { amount: 42900, currencyCode: "pln" },
    });
  });

  it("computes variant availability deterministically", () => {
    const product = mapStoreApiProduct(
      storeApiProduct({
        variants: [
          { id: "a", title: "a", inventory_quantity: 10, manage_inventory: true, options: [] },
          { id: "b", title: "b", inventory_quantity: 3, manage_inventory: true, options: [] },
          { id: "c", title: "c", inventory_quantity: 0, manage_inventory: true, options: [] },
          { id: "d", title: "d", inventory_quantity: 0, manage_inventory: true, allow_backorder: true, options: [] },
          { id: "e", title: "e", inventory_quantity: 0, manage_inventory: false, options: [] },
          { id: "f", title: "f", manage_inventory: true, options: [] },
        ],
      }),
    );
    expect(product.variants.map((variant) => variant.availability)).toEqual([
      "in_stock",
      "low_stock",
      "out_of_stock",
      "in_stock",
      "in_stock",
      "unknown",
    ]);
    expect(product.variants.every((variant) => variant.price === null)).toBe(true);
    expect(product.priceRange).toBeNull();
  });

  it("reports invalid_data for invalid data (without silent defaults)", () => {
    const expectInvalid = (raw: unknown) => {
      try {
        mapStoreApiProduct(raw);
        expect.unreachable("expected StoreError");
      } catch (error) {
        expect(error).toBeInstanceOf(StoreError);
        expect(error).toMatchObject({ code: "invalid_data" });
      }
    };
    expectInvalid(null);
    expectInvalid(storeApiProduct({ title: "" }));
    expectInvalid(storeApiProduct({ images: "not-an-array" }));
    expectInvalid(
      storeApiProduct({
        variants: [{ id: "x", title: "x", options: [{ id: "o", value: "40", option_id: "missing_option" }] }],
      }),
    );
    expectInvalid(
      storeApiProduct({
        variants: [{ id: "x", title: "x", options: [], calculated_price: { currency_code: "pln", calculated_amount: "429" } }],
      }),
    );
  });
});

describe("mapStoreApiCategory / mapStoreApiCollection", () => {
  it("maps a category and a collection", () => {
    expect(
      mapStoreApiCategory({ id: "c1", name: "Retro", handle: "retro", description: "", rank: 3, parent_category_id: null }),
    ).toEqual({ id: "c1", name: "Retro", handle: "retro", description: null, rank: 3, parentCategoryId: null, image: null, seo: { title: null, description: null } });

    expect(
      mapStoreApiCollection({ id: "col1", title: "New", handle: "new", metadata: { description: "Fresh." } }),
    ).toEqual({ id: "col1", title: "New", handle: "new", description: "Fresh.", seo: { title: null, description: null } });
  });

  it("reads SEO overrides from metadata (product, category, collection); invalid values are skipped", () => {
    const seoMetadata = { seo_title: "  Retro   sneakers ", seo_description: "Classic shapes.\n Modern fit." };
    expect(mapStoreApiCategory({ id: "c1", name: "Retro", handle: "retro", metadata: seoMetadata }).seo).toEqual({
      title: "Retro sneakers",
      description: "Classic shapes. Modern fit.",
    });
    expect(mapStoreApiCollection({ id: "col1", title: "New", handle: "new", metadata: seoMetadata }).seo.title).toBe(
      "Retro sneakers",
    );
    expect(mapStoreApiProduct(storeApiProduct({ metadata: { seo_title: "Runner", seo_description: "" } })).seo).toEqual({
      title: "Runner",
      description: null,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(mapStoreApiProduct(storeApiProduct({ metadata: { seo_title: 42 } })).seo.title).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
