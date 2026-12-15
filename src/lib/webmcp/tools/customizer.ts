import type { CartResponse } from "@/lib/cart/protocol";
import type { CustomizerController, CustomizerState } from "@/lib/product/customizer-controller";
import { resolveCustomizedVariant } from "@/lib/product/customized-selection";
import type { PurchaseData } from "@/lib/product/purchase";
import { MAX_LINE_QUANTITY } from "@/lib/store/cart/limits";
import { validateSelection, type VariantSelection } from "@/lib/store/variant-selection";
import { ToolInput, ToolInputError } from "../input";
import type { WebMcpTool } from "../register";
import { toolError, type ToolResult } from "../result";
import { awaitingUserError } from "../user-gate";
import { cartResult, type AddToBagInput } from "./cart";

/** Designing the shoe on the product page. The server validates the design again when it is added to the cart. */

export interface CustomizerToolDeps {
  customizer: CustomizerController;
  purchase: PurchaseData;
  addToBag(input: AddToBagInput): Promise<CartResponse>;
}

/** Options the customer still chooses for a custom design (the design replaces the color). */
function designOptions(purchase: PurchaseData, colorOptionId: string | null) {
  return purchase.options.filter((option) => option.id !== colorOptionId && option.values.length > 1);
}

function customizerResult(state: CustomizerState, purchase: PurchaseData): ToolResult {
  // Parts of one shoe usually share the palette — parts with the same colors are listed once.
  const palettes = new Map<string, string[]>();
  const zones = state.zones.filter((zone) => zone.available);
  for (const { zone, colors } of zones) {
    const key = JSON.stringify(colors);
    palettes.set(key, [...(palettes.get(key) ?? []), zone]);
  }
  return {
    ok: true,
    design_id: state.design.designId,
    is_custom: state.custom,
    colorway: state.colorway,
    parts: Object.fromEntries(zones.map((zone) => [zone.zone, zone.color])),
    available_colors: [...palettes].map(([key, parts]) => ({ parts, colors: JSON.parse(key) as string[] })),
    colorways: state.colorways.filter((colorway) => !colorway.soldOut).map((colorway) => colorway.name),
    options: Object.fromEntries(designOptions(purchase, state.colorOptionId).map((option) => [option.title, option.values])),
  };
}

/** `{ "Size": "42" }` → selection by option id; names and values are matched case-insensitively. */
function readSelection(purchase: PurchaseData, colorOptionId: string | null, values: Record<string, string>): VariantSelection {
  const selection: Record<string, string> = {};
  for (const option of purchase.options) {
    const [only] = option.values;
    if (option.values.length === 1 && only !== undefined && option.id !== colorOptionId) selection[option.id] = only;
  }
  const options = designOptions(purchase, colorOptionId);
  for (const [title, value] of Object.entries(values)) {
    const option = options.find((candidate) => candidate.title.toLowerCase() === title.toLowerCase());
    if (!option) throw new ToolInputError(`Unknown option "${title}". Available: ${options.map((candidate) => candidate.title).join(", ") || "none"}.`);
    const match = option.values.find((candidate) => candidate.toLowerCase() === value.toLowerCase());
    if (match === undefined) throw new ToolInputError(`"${value}" is not a value of "${option.title}". Available: ${option.values.join(", ")}.`);
    selection[option.id] = match;
  }
  return selection;
}

export function createCustomizerTools({ customizer, purchase, addToBag }: CustomizerToolDeps): WebMcpTool[] {
  return [
    {
      name: "customize_sneaker",
      description:
        "Design the sneaker shown on this page: start from a colorway and set colors of individual parts. The user sees the result in the 3D view. " +
        "Call it without arguments to read the current design and the available colors. A design is bought with add_custom_design_to_cart.",
      inputSchema: {
        type: "object",
        properties: {
          colorway: { type: "string", description: "Name from colorways. Resets the parts to this colorway." },
          parts: {
            type: "object",
            description: 'Part to color name, e.g. {"upper": "Black"}. Applied after the colorway.',
            additionalProperties: { type: "string" },
          },
        },
        additionalProperties: false,
      },
      execute: async (raw) => {
        const input = ToolInput.read(raw, ["colorway", "parts"]);
        const change = { colorway: input.optionalText("colorway"), zones: input.textMap("parts") };
        if (change.colorway !== null || Object.keys(change.zones).length > 0) {
          const result = customizer.apply(change);
          if (!result.ok) return toolError("invalid_design", `${result.message} Call customize_sneaker without arguments to see what is available.`);
        }
        return customizerResult(customizer.state(), purchase);
      },
    },
    {
      name: "add_custom_design_to_cart",
      description:
        "Add the sneaker with the user's custom design from this page to the shopping bag. Returns the updated bag. " +
        "For a standard colorway use add_to_cart with a variant_id.",
      inputSchema: {
        type: "object",
        properties: {
          design_id: { type: "string", description: "design_id from customize_sneaker, as approved by the user." },
          options: {
            type: "object",
            description: 'Remaining product options, e.g. {"Size": "42"}.',
            additionalProperties: { type: "string" },
          },
          quantity: { type: "integer", minimum: 1, maximum: MAX_LINE_QUANTITY, default: 1 },
        },
        required: ["design_id"],
        additionalProperties: false,
      },
      execute: async (raw) => {
        const blocked = awaitingUserError();
        if (blocked) return blocked;
        const input = ToolInput.read(raw, ["design_id", "options", "quantity"]);
        const designId = input.text("design_id");
        const quantity = input.integer("quantity", { min: 1, max: MAX_LINE_QUANTITY }) ?? 1;
        const state = customizer.state();
        // The user may have changed the colors on the page in the meantime.
        if (state.design.designId !== designId) {
          return toolError("design_changed", "The design on the page is different now. Read it with customize_sneaker and check it with the user.");
        }
        if (!state.custom) {
          return toolError("not_custom", "This design is a standard colorway. Change a part first, or use add_to_cart with a variant_id.");
        }
        const selection = readSelection(purchase, state.colorOptionId, input.textMap("options"));
        const result = state.colorOptionId
          ? resolveCustomizedVariant(purchase, selection, state.colorOptionId, state.colorway)
          : validateSelection(purchase, selection);
        switch (result.status) {
          case "incomplete":
            return toolError("option_required", `Choose "${result.missing.title}" in options first.`);
          case "unavailable":
            return toolError("insufficient_inventory", "This option is sold out. Choose another one.");
          case "invalid":
          case "no_variants":
            return toolError("not_available", "This combination is not available. Choose other options.");
          case "ok":
            return cartResult(await addToBag({ productId: state.productId, variantId: result.variant.id, quantity, design: state.design }));
        }
      },
    },
  ];
}
