import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCartSource } from "@/lib/store/adapters/mock/cart";
import { MOCK_CART_STATE_VERSION, readMockCartState, serializeMockCartState } from "@/lib/store/cart/mock-state";
import { customUrbanDesign, URBAN_40_SOLD_OUT, URBAN_41, URBAN_45 } from "./fixtures";

/** Mock cart: state format in localStorage, versioning, corrupted data, reconciliation with the catalog. */

afterEach(() => vi.restoreAllMocks());

function quiet() {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

describe("mock cart state (localStorage)", () => {
  it("page refresh: the same token restores the same cart", async () => {
    const source = createMockCartSource();
    const design = await customUrbanDesign();
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 2, design });
    const token = added.token;
    expect(token).not.toBeNull();
    // New instance = new server process; state comes solely from the token.
    const restored = await createMockCartSource().retrieve(token);
    expect(restored.cart).toEqual(added.cart);
    expect(restored.notices).toEqual([]);
  });

  it("the token contains the version and only identifiers, quantities and the design — no prices", async () => {
    const design = await customUrbanDesign();
    const token = serializeMockCartState({ lines: [{ id: "x", variantId: URBAN_41, quantity: 1, design }] });
    const parsed: unknown = JSON.parse(token ?? "null");
    expect(parsed).toMatchObject({ v: MOCK_CART_STATE_VERSION });
    expect(token).not.toMatch(/amount|price|total/i);
    expect(token).toContain(design.designId);
  });

  it("empty cart → null token (the localStorage entry is removed)", async () => {
    const source = createMockCartSource();
    const added = await source.addLineItem(null, { variantId: URBAN_41, quantity: 1, design: null });
    const line = added.cart.items[0];
    if (!line) throw new Error("missing line");
    expect((await source.removeLineItem(added.token, { lineItemId: line.id })).token).toBeNull();
  });

  it.each([
    ["corrupted JSON", "{not json"],
    ["different format version", JSON.stringify({ v: 999, lines: [] })],
    ["wrong shape", JSON.stringify({ v: MOCK_CART_STATE_VERSION, lines: "x" })],
  ])("%s → empty cart with a cart_reset message", async (_label, token) => {
    quiet();
    const result = await createMockCartSource().retrieve(token);
    expect(result.cart.items).toEqual([]);
    expect(result.notices).toMatchObject([{ code: "cart_reset" }]);
  });

  it("invalid line items are rejected, valid ones stay", async () => {
    quiet();
    const token = JSON.stringify({
      v: MOCK_CART_STATE_VERSION,
      lines: [
        { variantId: URBAN_41, quantity: 1 },
        { variantId: URBAN_41, quantity: 0 },
        { variantId: URBAN_41, quantity: 2.5 },
        { variantId: 42, quantity: 1 },
        { variantId: URBAN_45, quantity: 1, metadata: { design: { version: 1, zones: {} } } },
      ],
    });
    const state = readMockCartState(token);
    expect(state.state.lines.map((line) => line.variantId)).toEqual([URBAN_41]);
    expect(state.notices).toMatchObject([{ code: "item_removed" }]);
  });

  it("a design inconsistent with designId (manual edit) is rejected", async () => {
    quiet();
    const design = await customUrbanDesign();
    const token = serializeMockCartState({ lines: [{ id: "x", variantId: URBAN_41, quantity: 1, design }] }) ?? "";
    const tampered = token.replace(/"#[0-9A-F]{6}"/, '"#000001"');
    expect(readMockCartState(tampered).state.lines).toEqual([]);
  });

  it("an unknown variant disappears, quantity above stock is reduced, a sold-out variant disappears — with messages", async () => {
    const token = JSON.stringify({
      v: MOCK_CART_STATE_VERSION,
      lines: [
        { variantId: "variant_gone", quantity: 1 },
        { variantId: URBAN_45, quantity: 9 },
        { variantId: URBAN_40_SOLD_OUT, quantity: 1 },
      ],
    });
    const result = await createMockCartSource().retrieve(token);
    expect(result.cart.items).toMatchObject([{ variantId: URBAN_45, quantity: 3, maxQuantity: 3 }]);
    expect(result.notices.map((notice) => notice.code).sort()).toEqual(["item_removed", "item_removed", "quantity_adjusted"]);
    expect(JSON.parse(result.token ?? "null")).toMatchObject({ lines: [{ variantId: URBAN_45, quantity: 3 }] });
  });

  it("out of stock → insufficient_inventory", async () => {
    const source = createMockCartSource();
    await expect(source.addLineItem(null, { variantId: URBAN_40_SOLD_OUT, quantity: 1, design: null })).rejects.toMatchObject({
      code: "insufficient_inventory",
    });
    const added = await source.addLineItem(null, { variantId: URBAN_45, quantity: 1, design: null });
    const line = added.cart.items[0];
    if (!line) throw new Error("missing line");
    await expect(source.updateLineItem(added.token, { lineItemId: line.id, quantity: 4 })).rejects.toMatchObject({
      code: "insufficient_inventory",
    });
  });

  it("the line item image matches the variant color, design color names come from product data", async () => {
    const design = await customUrbanDesign();
    const result = await createMockCartSource().addLineItem(null, { variantId: URBAN_41, quantity: 1, design });
    const line = result.cart.items[0];
    expect(line?.thumbnail?.url).toBe("/images/products/urban-runner/grape-teal.png");
    expect(line?.design?.swatches.every((swatch) => typeof swatch.name === "string")).toBe(true);
    expect(line?.options).toEqual([
      { title: "Color", value: "Grape / Teal" },
      { title: "Size", value: "41" },
    ]);
  });
});
