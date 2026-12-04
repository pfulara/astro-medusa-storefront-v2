import { describe, expect, it } from "vitest";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { createMockCheckoutSource } from "@/lib/store/adapters/mock/checkout";
import { createMockCatalogSource } from "@/lib/store/adapters/mock/catalog";
import { createMockMerchandisingSource } from "@/lib/store/adapters/mock/merchandising";
import { createMockReviewsSource } from "@/lib/store/adapters/mock/reviews";
import { createMockCustomerSource } from "@/lib/store/adapters/mock/customer";
import type { StoreSources } from "@/lib/store/contracts";
import { createStoreSources } from "@/lib/store/factory";
import { addToCart, getCart, updateCartItem } from "@/lib/store/services/cart";
import {
  CARE_KIT,
  CARE_KIT_PRODUCT_ID,
  customUrbanDesign,
  URBAN_40_SOLD_OUT,
  URBAN_41,
  URBAN_CUSTOM_41,
  URBAN_PRODUCT_ID,
} from "./fixtures";

/** Input validation in the cart services — shared by both modes, before the adapter. */

function sources(): StoreSources {
  return {
    mode: "mock",
    catalog: createMockCatalogSource(),
    cart: createMockCartSource(),
    checkout: createMockCheckoutSource(),
    merchandising: createMockMerchandisingSource(),
    reviews: createMockReviewsSource(),
    customer: createMockCustomerSource(),
  };
}

const add = (input: Partial<Parameters<typeof addToCart>[1]>) =>
  addToCart(null, { productId: URBAN_PRODUCT_ID, variantId: URBAN_41, quantity: 1, design: null, ...input }, sources());

describe("addToCart", () => {
  it("adds a variant and returns the line item ID", async () => {
    const result = await add({});
    expect(result.cart.itemCount).toBe(1);
    expect(result.lineItemId).toBe(result.cart.items[0]?.id);
  });

  it.each([0, -1, 1.5, Number.NaN])("invalid quantity %s → invalid_input", async (quantity) => {
    await expect(add({ quantity })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("quantity above the line item limit → quantity_limit", async () => {
    await expect(add({ quantity: 11 })).rejects.toMatchObject({ code: "quantity_limit" });
  });

  it("variant of another product → invalid_input; unknown product → not_found", async () => {
    await expect(add({ variantId: CARE_KIT })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(add({ productId: "prod_missing" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("sold-out variant → insufficient_inventory", async () => {
    await expect(add({ variantId: URBAN_40_SOLD_OUT })).rejects.toMatchObject({ code: "insufficient_inventory" });
  });

  it("the design is validated against the product specification", async () => {
    const design = await customUrbanDesign();
    const ok = await add({ variantId: URBAN_CUSTOM_41, design });
    expect(ok.cart.items[0]?.design?.designId).toBe(design.designId);

    const custom = (input: Partial<Parameters<typeof addToCart>[1]>) => add({ variantId: URBAN_CUSTOM_41, ...input });
    await expect(custom({ design: { ...design, zones: { upper: "#123456" } } })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(custom({ design: { ...design, productId: CARE_KIT_PRODUCT_ID } })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(custom({ design: "not a design" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("Custom variant: price and stock from the Custom variant (no limit), line item label", async () => {
    const design = await customUrbanDesign();
    const result = await add({ variantId: URBAN_CUSTOM_41, quantity: 10, design });
    const line = result.cart.items[0];
    expect(line?.variantId).toBe(URBAN_CUSTOM_41);
    expect(line?.unitPrice).toEqual({ amount: 55900, currencyCode: "pln" });
    expect(line?.options).toContainEqual(expect.objectContaining({ title: "Color", value: "Custom" }));
  });

  it("Custom variant without a design → invalid_input; a design on a regular variant of a product with Custom → invalid_input", async () => {
    await expect(add({ variantId: URBAN_CUSTOM_41 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(add({ variantId: URBAN_41, design: await customUrbanDesign() })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("a product without a customizer does not accept a design", async () => {
    const design = await customUrbanDesign();
    await expect(add({ productId: CARE_KIT_PRODUCT_ID, variantId: CARE_KIT, design })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("updateCartItem", () => {
  it("validates the line item ID and quantity", async () => {
    await expect(updateCartItem(null, { lineItemId: " ", quantity: 1 }, sources())).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateCartItem(null, { lineItemId: "line_x", quantity: 0 }, sources())).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("medusa mode", () => {
  it("a backend error does not start the mock cart", async () => {
    const medusa = createStoreSources({ mode: "medusa", backendUrl: "http://127.0.0.1:9", publishableKey: "pk_test" });
    expect(medusa.cart.persistence).toBe("server");
    // Variant validation requires the Medusa catalog — an unavailable backend is an explicit error, not mock data.
    await expect(
      addToCart(null, { productId: URBAN_PRODUCT_ID, variantId: URBAN_41, quantity: 1, design: null }, medusa),
    ).rejects.toMatchObject({ code: "backend_unavailable" });
    // Reading without a cart does not require the backend and does not create a cart.
    expect((await getCart(null, medusa)).cart.items).toEqual([]);
  });
});
