import { describe, expect, it } from "vitest";
import type { CartSource } from "@/lib/store/contracts";
import { createMedusaCartSource } from "@/lib/store/adapters/medusa/cart";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { StoreError } from "@/lib/store/errors";
import { createFakeMedusa, FAKE_VARIANTS } from "./fake-medusa";
import { CARE_KIT, customUrbanDesign, URBAN_41, URBAN_45 } from "./fixtures";

/**
 * Shared cart contract — the same scenario for the mock adapter and the
 * Medusa adapter (with a Store API mock). The token is passed on the way the
 * endpoint does it (mock: state from localStorage; Medusa: cart_id from the cookie).
 */

const adapters: Array<[string, () => CartSource]> = [
  ["mock", () => createMockCartSource()],
  [
    "medusa",
    () => createMedusaCartSource({ backendUrl: "http://medusa.test", publishableKey: "pk_test", fetch: createFakeMedusa(FAKE_VARIANTS).fetch }),
  ],
];

describe.each(adapters)("CartSource — %s", (_name, create) => {
  it("empty cart without a token: no line items, currency or totals", async () => {
    const result = await create().retrieve(null);
    expect(result.token).toBeNull();
    expect(result.cart).toMatchObject({ items: [], itemCount: 0, subtotal: null, total: null });
  });

  it("adding, merging the same variant, totals in minor units", async () => {
    const source = create();
    const first = await source.addLineItem(null, { variantId: URBAN_41, quantity: 2, design: null });
    expect(first.token).not.toBeNull();
    expect(first.cart.itemCount).toBe(2);
    expect(first.cart.subtotal).toEqual({ amount: 85800, currencyCode: "pln" });

    const second = await source.addLineItem(first.token, { variantId: URBAN_41, quantity: 1, design: null });
    expect(second.cart.items).toHaveLength(1);
    expect(second.cart.items[0]).toMatchObject({
      variantId: URBAN_41,
      productTitle: "Urban Runner",
      quantity: 3,
      unitPrice: { amount: 42900, currencyCode: "pln" },
      total: { amount: 128700, currencyCode: "pln" },
      design: null,
    });

    const third = await source.addLineItem(second.token, { variantId: CARE_KIT, quantity: 1, design: null });
    expect(third.cart.itemCount).toBe(4);
    expect(third.cart.subtotal).toEqual({ amount: 128700 + 8900, currencyCode: "pln" });
    expect(third.cart.total).toEqual(third.cart.subtotal);
  });

  it("a 3D design creates a separate line item and is preserved (designId, colors) on re-read", async () => {
    const source = create();
    const design = await customUrbanDesign();
    const plain = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const custom = await source.addLineItem(plain.token, { variantId: URBAN_41, quantity: 1, design });
    expect(custom.cart.items).toHaveLength(2);

    const restored = await source.retrieve(custom.token);
    const line = restored.cart.items.find((item) => item.design !== null);
    expect(line?.design?.designId).toBe(design.designId);
    expect(line?.design?.design.zones).toEqual(design.zones);
    expect(line?.design?.swatches.length).toBe(Object.keys(design.zones).length);

    const again = await source.addLineItem(restored.token, { variantId: URBAN_41, quantity: 1, design });
    expect(again.cart.items.find((item) => item.design?.designId === design.designId)?.quantity).toBe(2);
  });

  it("changing quantity and removing update the totals", async () => {
    const source = create();
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const withKit = await source.addLineItem(added.token, { variantId: CARE_KIT, quantity: 1, design: null });
    const urbanLine = withKit.cart.items.find((item) => item.variantId === URBAN_41);
    if (!urbanLine) throw new Error("missing line");

    const updated = await source.updateLineItem(withKit.token, { lineItemId: urbanLine.id, quantity: 4 });
    expect(updated.cart.itemCount).toBe(5);
    expect(updated.cart.subtotal?.amount).toBe(4 * 42900 + 8900);

    const removed = await source.removeLineItem(updated.token, { lineItemId: urbanLine.id });
    expect(removed.cart.items.map((item) => item.variantId)).toEqual([CARE_KIT]);
    expect(removed.cart.subtotal?.amount).toBe(8900);
  });

  it("unknown line item → not_found", async () => {
    const source = create();
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    await expect(source.updateLineItem(added.token, { lineItemId: "nope", quantity: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(source.removeLineItem(added.token, { lineItemId: "nope" })).rejects.toBeInstanceOf(StoreError);
  });

  it("quantity above stock is rejected, cart unchanged", async () => {
    const source = create();
    const added = await source.addLineItem(null, { variantId: URBAN_45, quantity: 3, design: null });
    await expect(source.addLineItem(added.token, { variantId: URBAN_45, quantity: 1, design: null })).rejects.toBeInstanceOf(StoreError);
    const after = await source.retrieve(added.token);
    expect(after.cart.items[0]?.quantity).toBe(3);
  });

  it("merging above the line item quantity limit → quantity_limit", async () => {
    const source = create();
    const added = await source.addLineItem(null, { variantId: CARE_KIT, quantity: 10, design: null });
    await expect(source.addLineItem(added.token, { variantId: CARE_KIT, quantity: 1, design: null })).rejects.toMatchObject({
      code: "quantity_limit",
    });
  });

  it("clearing the cart", async () => {
    const source = create();
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const cleared = await source.clear(added.token);
    expect(cleared.cart.items).toEqual([]);
    expect(cleared.cart.itemCount).toBe(0);
  });
});
