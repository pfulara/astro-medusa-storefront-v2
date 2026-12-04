import { describe, expect, it } from "vitest";
import {
  applyOptionChange,
  findVariant,
  getOptionStates,
  normalizeSelection,
  requiresVariantSelection,
  validateSelection,
  type SelectableProduct,
  type SelectableVariant,
} from "@/lib/store/variant-selection";
import type { Availability } from "@/lib/store/types";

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
 * Black: 40 sold out, 41 available, 42 does not exist.
 * White: 40, 41, 42 available. Green: all sold out.
 */
const sneaker: SelectableProduct = {
  options: [
    { id: "color", title: "Color", values: ["Black", "White", "Green"] },
    { id: "size", title: "Size", values: ["40", "41", "42"] },
  ],
  variants: [
    variant("black-40", "Black", "40", "out_of_stock"),
    variant("black-41", "Black", "41", "low_stock"),
    variant("white-40", "White", "40"),
    variant("white-41", "White", "41"),
    variant("white-42", "White", "42"),
    variant("green-40", "Green", "40", "out_of_stock"),
  ],
};

/** Product without options — a single variant (shape from the “Care Kit” mock). */
const singleVariant: SelectableProduct = {
  options: [],
  variants: [{ id: "default", availability: "in_stock", options: [] }],
};

/** Product created in Medusa without options: a default option with a single value. */
const medusaDefault: SelectableProduct = {
  options: [{ id: "opt_default", title: "Default option", values: ["Default option value"] }],
  variants: [{ id: "default", availability: "unknown", options: [{ optionId: "opt_default", value: "Default option value" }] }],
};

function statuses(product: SelectableProduct, selection: Record<string, string>, optionId: string) {
  const state = getOptionStates(product, selection).find((candidate) => candidate.optionId === optionId);
  return Object.fromEntries(state?.values.map((value) => [value.value, value.status]) ?? []);
}

describe("requiresVariantSelection", () => {
  it("requires a selection only with more than one variant", () => {
    expect(requiresVariantSelection(sneaker)).toBe(true);
    expect(requiresVariantSelection(singleVariant)).toBe(false);
    expect(requiresVariantSelection(medusaDefault)).toBe(false);
  });
});

describe("getOptionStates — hierarchical dependencies", () => {
  it("first option: a value is sold out only when all its variants are sold out", () => {
    expect(statuses(sneaker, {}, "color")).toEqual({ Black: "available", White: "available", Green: "sold_out" });
  });

  it("the second option depends on the selected first one", () => {
    expect(statuses(sneaker, { color: "Black" }, "size")).toEqual({ "40": "sold_out", "41": "available", "42": "not_offered" });
    expect(statuses(sneaker, { color: "White" }, "size")).toEqual({ "40": "available", "41": "available", "42": "available" });
  });

  it("choosing a later option does not block an earlier one", () => {
    expect(statuses(sneaker, { size: "42" }, "color")).toEqual({ Black: "available", White: "available", Green: "sold_out" });
  });

  it("marks selected values", () => {
    const [color] = getOptionStates(sneaker, { color: "White" });
    expect(color?.selectedValue).toBe("White");
    expect(color?.values.filter((value) => value.selected).map((value) => value.value)).toEqual(["White"]);
  });
});

describe("normalizeSelection / applyOptionChange", () => {
  it("removes unknown options and values", () => {
    expect(normalizeSelection(sneaker, { color: "Purple", size: "41", foo: "bar" })).toEqual({ size: "41" });
  });

  it("changing the color clears a size that is no longer available", () => {
    expect(applyOptionChange(sneaker, { color: "White", size: "42" }, "color", "Black")).toEqual({ color: "Black" });
    expect(applyOptionChange(sneaker, { color: "White", size: "41" }, "color", "Black")).toEqual({ color: "Black", size: "41" });
  });

  it("keeps a complete selection of an existing, sold-out variant (e.g. from a link)", () => {
    expect(normalizeSelection(sneaker, { color: "Black", size: "40" })).toEqual({ color: "Black", size: "40" });
  });

  it("automatically selects options with a single value", () => {
    expect(normalizeSelection(medusaDefault, {})).toEqual({ opt_default: "Default option value" });
  });
});

describe("findVariant / validateSelection", () => {
  it("an incomplete selection points to the first missing option", () => {
    expect(validateSelection(sneaker, {})).toEqual({ status: "incomplete", missing: { optionId: "color", title: "Color" } });
    expect(validateSelection(sneaker, { color: "White" })).toEqual({ status: "incomplete", missing: { optionId: "size", title: "Size" } });
  });

  it("a complete selection returns the variant", () => {
    expect(validateSelection(sneaker, { color: "Black", size: "41" })).toMatchObject({ status: "ok", variant: { id: "black-41" } });
  });

  it("a sold-out variant fails purchase validation", () => {
    expect(validateSelection(sneaker, { color: "Black", size: "40" })).toMatchObject({ status: "unavailable", variant: { id: "black-40" } });
  });

  it("a nonexistent combination is invalid", () => {
    expect(findVariant(sneaker, { color: "Black", size: "42" })).toBeNull();
    expect(validateSelection(sneaker, { color: "Black", size: "42" })).toEqual({ status: "invalid" });
  });

  it("a product with a single variant requires no selection", () => {
    expect(validateSelection(singleVariant, {})).toMatchObject({ status: "ok", variant: { id: "default" } });
    expect(validateSelection(medusaDefault, {})).toMatchObject({ status: "ok", variant: { id: "default" } });
  });

  it("a product without variants cannot be purchased", () => {
    expect(validateSelection({ options: [], variants: [] }, {})).toEqual({ status: "no_variants" });
  });
});
