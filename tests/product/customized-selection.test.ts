import { describe, expect, it } from "vitest";
import { buildCartView } from "@/lib/cart/view";
import {
  CUSTOMIZED_LABEL,
  getCustomizedOptionStates,
  isColorOptionTitle,
  normalizeCustomizedSelection,
  resolveCustomizedVariant,
} from "@/lib/product/customized-selection";
import type { Availability, Cart, CartLineItem } from "@/lib/store/types";
import type { SelectableProduct, SelectableVariant } from "@/lib/store/variant-selection";

function variant(id: string, color: string, size: string, availability: Availability = "in_stock"): SelectableVariant {
  return {
    id,
    availability,
    options: [
      { optionId: "color", value: color },
      { optionId: "size", value: size },
    ],
  };
}

/**
 * Black: 40 sold out, 41 available. White: 40, 41, 42 available.
 * Green: 43 sold out (the only variant in this size).
 */
const sneaker: SelectableProduct = {
  options: [
    { id: "color", title: "Color", values: ["Black", "White", "Green"] },
    { id: "size", title: "Size", values: ["40", "41", "42", "43"] },
  ],
  variants: [
    variant("black-40", "Black", "40", "out_of_stock"),
    variant("black-41", "Black", "41", "low_stock"),
    variant("white-40", "White", "40"),
    variant("white-41", "White", "41"),
    variant("white-42", "White", "42"),
    variant("green-43", "Green", "43", "out_of_stock"),
  ],
};

describe("isColorOptionTitle", () => {
  it.each([
    ["Color", true],
    [" colour ", true],
    ["Size", false],
  ])("%j → %s", (title, expected) => {
    expect(isColorOptionTitle(title)).toBe(expected);
  });
});

describe("resolveCustomizedVariant", () => {
  it("no size: size is missing, color is not required", () => {
    expect(resolveCustomizedVariant(sneaker, {}, "color", "Black")).toEqual({
      status: "incomplete",
      missing: { optionId: "size", title: "Size" },
    });
  });

  it("base variant in the design color when available", () => {
    const result = resolveCustomizedVariant(sneaker, { size: "41" }, "color", "Black");
    expect(result).toMatchObject({ status: "ok", variant: { id: "black-41" } });
  });

  it("base color sold out in this size → first available variant", () => {
    const result = resolveCustomizedVariant(sneaker, { size: "40" }, "color", "Black");
    expect(result).toMatchObject({ status: "ok", variant: { id: "white-40" } });
  });

  it("base color missing in the size or no base color → first available", () => {
    expect(resolveCustomizedVariant(sneaker, { size: "42" }, "color", "Black")).toMatchObject({ variant: { id: "white-42" } });
    expect(resolveCustomizedVariant(sneaker, { size: "41" }, "color", null)).toMatchObject({ variant: { id: "black-41" } });
  });

  it("size sold out in all colors → unavailable", () => {
    const result = resolveCustomizedVariant(sneaker, { size: "43" }, "color", null);
    expect(result).toMatchObject({ status: "unavailable", variant: { id: "green-43" } });
  });

  it("ignores a color left over in the selection", () => {
    const result = resolveCustomizedVariant(sneaker, { color: "Green", size: "41" }, "color", "White");
    expect(result).toMatchObject({ status: "ok", variant: { id: "white-41" } });
  });

  it("product without variants", () => {
    expect(resolveCustomizedVariant({ ...sneaker, variants: [] }, { size: "41" }, "color", null)).toEqual({ status: "no_variants" });
  });
});

describe("getCustomizedOptionStates", () => {
  it("color without a selection, labeled “Customized”; sizes available in any color", () => {
    const [color, size] = getCustomizedOptionStates(sneaker, { color: "Black", size: "40" }, "color");
    expect(color?.selectedValue).toBe(CUSTOMIZED_LABEL);
    expect(color?.values.every((value) => !value.selected)).toBe(true);
    // Black 40 is sold out, but White 40 is available — with a custom design the size is available.
    expect(size?.values.map((value) => [value.value, value.status, value.selected])).toEqual([
      ["40", "available", true],
      ["41", "available", false],
      ["42", "available", false],
      ["43", "sold_out", false],
    ]);
  });
});

describe("normalizeCustomizedSelection", () => {
  it("removes the color, keeps the size (even if unavailable in the previous color)", () => {
    expect(normalizeCustomizedSelection(sneaker, { color: "Black", size: "42" }, "color")).toEqual({ size: "42" });
  });

  it("rejects an unknown size", () => {
    expect(normalizeCustomizedSelection(sneaker, { size: "47" }, "color")).toEqual({});
  });
});

describe("buildCartView — line item label with a custom design", () => {
  const money = (amount: number) => ({ amount, currencyCode: "pln" });
  const line: CartLineItem = {
    id: "line_1",
    productId: "prod_1",
    productHandle: "runner",
    productTitle: "Runner",
    variantId: "black-41",
    variantTitle: "Black / 41",
    options: [
      { title: "Color", value: "Black" },
      { title: "Size", value: "41" },
    ],
    thumbnail: null,
    quantity: 1,
    maxQuantity: 10,
    unitPrice: money(42900),
    total: money(42900),
    design: null,
  };
  const cart = (items: CartLineItem[]): Cart => ({
    id: "cart_1",
    currencyCode: "pln",
    items,
    itemCount: items.length,
    subtotal: money(42900 * items.length),
    total: money(42900 * items.length),
  });
  const resolveImage = async () => null;

  it("base variant color replaced by “Customized”; without a design — the variant color", async () => {
    const custom: CartLineItem = {
      ...line,
      id: "line_2",
      design: {
        designId: "d_abc",
        design: {
          version: 1,
          productId: "prod_1",
          modelSrc: "/models/runner.glb",
          modelVersion: 1,
          zones: { upper: "#FF0000" },
          presetId: null,
          designId: "d_abc",
        },
        swatches: [{ zone: "upper", hex: "#FF0000", name: "Red" }],
      },
    };
    const view = await buildCartView(cart([line, custom]), "en", resolveImage);
    expect(view.items.map((item) => item.variantLabel)).toEqual(["Color: Black · Size: 41", "Color: Customized · Size: 41"]);
  });
});
