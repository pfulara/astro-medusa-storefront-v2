import { describe, expect, it, vi } from "vitest";
import type { CustomizerController, CustomizerState } from "@/lib/product/customizer-controller";
import { buildPurchaseData } from "@/lib/product/purchase-data";
import { findColorOptionId } from "@/lib/product/customizer";
import type { CartResponse } from "@/lib/cart/protocol";
import { createCustomizerTools } from "@/lib/webmcp/tools/customizer";
import type { AddToBagInput } from "@/lib/webmcp/tools/cart";
import { customUrbanDesign, getMockProduct, URBAN_CUSTOM_41, URBAN_PRODUCT_ID } from "../cart/fixtures";

async function setup(overrides: Partial<CustomizerState> = {}) {
  const product = await getMockProduct("urban-runner");
  const design = await customUrbanDesign();
  const state: CustomizerState = {
    productId: product.id,
    colorOptionId: findColorOptionId(product),
    colorway: null,
    custom: true,
    design,
    colorways: [{ name: "Grape Teal", soldOut: false }, { name: "Gone", soldOut: true }],
    zones: [
      { zone: "upper", color: "Grape", available: true, colors: ["Grape", "Black"] },
      { zone: "sole", color: "Black", available: true, colors: ["Grape", "Black"] },
      { zone: "logo", color: null, available: false, colors: ["Red"] },
    ],
    ...overrides,
  };
  const apply = vi.fn<CustomizerController["apply"]>(() => ({ ok: true }));
  const addToBag = vi.fn<(input: AddToBagInput) => Promise<CartResponse>>(async () => ({
    ok: true,
    cart: { itemCount: 1, items: [], subtotal: null, total: null },
    token: null,
    persistence: "client",
    notices: [],
    lineItemId: null,
  }));
  const tools = createCustomizerTools({ customizer: { state: () => state, apply }, purchase: buildPurchaseData(product, "en"), addToBag });
  const run = async (name: string, input: unknown = {}) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.execute(input, new AbortController().signal);
  };
  return { run, apply, addToBag, design };
}

describe("customizer tools", () => {
  it("reading the design changes nothing; shared palettes and unavailable parts are not repeated", async () => {
    const { run, apply, design } = await setup();
    const result = await run("customize_sneaker");
    expect(result).toMatchObject({
      ok: true,
      design_id: design.designId,
      parts: { upper: "Grape", sole: "Black" },
      available_colors: [{ parts: ["upper", "sole"], colors: ["Grape", "Black"] }],
      colorways: ["Grape Teal"],
    });
    expect(result).toHaveProperty("options.Size");
    expect(result).not.toHaveProperty("options.Color");
    expect(apply).not.toHaveBeenCalled();
  });

  it("a rejected change explains itself", async () => {
    const { run, apply } = await setup();
    apply.mockReturnValueOnce({ ok: false, message: `This shoe has no part "lace".` });
    expect(await run("customize_sneaker", { parts: { lace: "Red" } })).toMatchObject({
      ok: false,
      error: { code: "invalid_design", message: expect.stringContaining(`no part "lace"`) },
    });
  });

  it("the design goes to the cart on the Custom variant in the chosen size", async () => {
    const { run, addToBag, design } = await setup();
    expect(await run("add_custom_design_to_cart", { design_id: design.designId, options: { size: "41" }, quantity: 2 })).toMatchObject({ ok: true });
    expect(addToBag).toHaveBeenCalledWith({ productId: URBAN_PRODUCT_ID, variantId: URBAN_CUSTOM_41, quantity: 2, design });
  });

  it("missing size, a changed design and a standard colorway are refused", async () => {
    const { run, addToBag, design } = await setup();
    expect(await run("add_custom_design_to_cart", { design_id: design.designId })).toMatchObject({ ok: false, error: { code: "option_required" } });
    expect(await run("add_custom_design_to_cart", { design_id: "dsn_old", options: { Size: "41" } })).toMatchObject({ error: { code: "design_changed" } });
    await expect(run("add_custom_design_to_cart", { design_id: design.designId, options: { Size: "99" } })).rejects.toThrow(/not a value of "Size"/);
    await expect(run("add_custom_design_to_cart", { design_id: design.designId, options: { Color: "Black" } })).rejects.toThrow(/Unknown option/);
    const standard = await setup({ custom: false });
    expect(await standard.run("add_custom_design_to_cart", { design_id: design.designId, options: { Size: "41" } })).toMatchObject({ error: { code: "not_custom" } });
    expect(addToBag).not.toHaveBeenCalled();
  });
});
