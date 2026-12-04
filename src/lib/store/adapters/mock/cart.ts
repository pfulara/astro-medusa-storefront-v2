import productsJson from "@/data/mock/products.json";
import type { CartAddition, CartResult, CartSource } from "../../contracts";
import { MAX_LINE_QUANTITY } from "../../cart/limits";
import { toLineItemDesign } from "../../cart/line-design";
import {
  emptyMockCartState,
  MOCK_CART_ID,
  mockLineId,
  readMockCartState,
  serializeMockCartState,
  type MockCartLine,
  type MockCartState,
} from "../../cart/mock-state";
import { assertQuantityLimit } from "../../cart/quantity";
import { StoreError } from "../../errors";
import { createMoney } from "../../money";
import type { Cart, CartLineItem, CartNotice, Product, ProductImage, ProductVariant } from "../../types";
import {
  asObject,
  readOptionalArray,
  readOptionalBoolean,
  readOptionalInteger,
  readOptionalObject,
  readOptionalString,
  readString,
} from "../../validation";
import { mapStoreApiProduct, readListEnvelope } from "../shared/store-api";

/**
 * Cart in mock mode — a simulation of Store API operations on the local catalog.
 *
 * The state (line items) belongs to the browser (`cart/mock-state.ts`); the adapter is
 * stateless: on every operation it validates the state, computes prices from the catalog,
 * and enforces stock levels and totals. The result is deterministic — the same
 * input yields the same cart.
 */

interface VariantEntry {
  product: Product;
  variant: ProductVariant;
  /** Stock level; `null` = unlimited (no stock management or backorder). */
  inventory: number | null;
  image: ProductImage | null;
}

export interface MockCartInput {
  products: unknown;
}

function parseVariants(input: MockCartInput): Map<string, VariantEntry> {
  const entries = new Map<string, VariantEntry>();
  readListEnvelope(input.products, "products", "products.json").forEach((raw, index) => {
    const path = `products[${index}]`;
    const rawProduct = asObject(raw, path);
    const status = readOptionalString(rawProduct, "status", path);
    if (status !== null && status !== "published") return;
    const product = mapStoreApiProduct(raw, path);

    // Variant color image: `image.metadata.color` (mock) → product thumbnail as a fallback.
    const imageColors = new Map<string, string>();
    readOptionalArray(rawProduct, "images", path).forEach((rawImage, imageIndex) => {
      const imagePath = `${path}.images[${imageIndex}]`;
      const image = asObject(rawImage, imagePath);
      const metadata = readOptionalObject(image, "metadata", imagePath);
      const color = metadata ? readOptionalString(metadata, "color", `${imagePath}.metadata`) : null;
      if (color) imageColors.set(color, readString(image, "id", imagePath));
    });

    // Custom variants (stage 19) are separate — matched by ID, not by position in the data.
    const byId = new Map([...product.variants, ...product.customVariants].map((variant) => [variant.id, variant]));
    readOptionalArray(rawProduct, "variants", path).forEach((rawVariant, variantIndex) => {
      const variantPath = `${path}.variants[${variantIndex}]`;
      const source = asObject(rawVariant, variantPath);
      const variant = byId.get(readString(source, "id", variantPath));
      if (!variant) return;
      const unlimited =
        readOptionalBoolean(source, "manage_inventory", variantPath) === false ||
        readOptionalBoolean(source, "allow_backorder", variantPath) === true;
      const inventory = unlimited ? null : Math.max(0, readOptionalInteger(source, "inventory_quantity", variantPath) ?? 0);
      const imageId = variant.options.map((option) => imageColors.get(option.value)).find((id) => id !== undefined);
      const image = product.images.find((candidate) => candidate.id === imageId) ?? product.thumbnail;
      entries.set(variant.id, { product, variant, inventory, image });
    });
  });
  return entries;
}

function lineLimit(entry: VariantEntry): number {
  return entry.inventory === null ? MAX_LINE_QUANTITY : Math.min(MAX_LINE_QUANTITY, entry.inventory);
}

function colorNameLookup(product: Product) {
  return (zone: string, hex: string): string | null =>
    product.customizer?.zoneColors[zone]?.find((color) => color.hex === hex)?.name ?? null;
}

export function createMockCartSource(input: MockCartInput = { products: productsJson }): CartSource {
  let cache: Map<string, VariantEntry> | null = null;
  const variants = () => (cache ??= parseVariants(input));

  /**
   * Reconciling the state with the catalog: line items without a variant / price disappear,
   * quantities above the stock level are reduced — with a message for the customer.
   */
  function reconcile(state: MockCartState): { state: MockCartState; notices: CartNotice[] } {
    const notices: CartNotice[] = [];
    const lines: MockCartLine[] = [];
    for (const line of state.lines) {
      const entry = variants().get(line.variantId);
      if (!entry || entry.variant.price === null || (line.design && line.design.productId !== entry.product.id)) {
        notices.push({ code: "item_removed", message: "An item in your bag is no longer available and was removed." });
        continue;
      }
      const limit = lineLimit(entry);
      if (limit === 0) {
        notices.push({ code: "item_removed", message: `${entry.product.title} (${entry.variant.title}) sold out and was removed from your bag.` });
        continue;
      }
      if (line.quantity > limit) {
        notices.push({ code: "quantity_adjusted", message: `Only ${limit} of ${entry.product.title} (${entry.variant.title}) can be ordered — the quantity was updated.` });
        lines.push({ ...line, quantity: limit });
        continue;
      }
      lines.push(line);
    }
    return { state: { lines }, notices };
  }

  function buildCart(state: MockCartState): Cart {
    const items: CartLineItem[] = state.lines.map((line) => {
      const entry = variants().get(line.variantId);
      const price = entry?.variant.price;
      if (!entry || !price) throw new StoreError("invalid_data", `Cart line "${line.id}" was not reconciled`);
      const { product, variant } = entry;
      return {
        id: line.id,
        productId: product.id,
        productHandle: product.handle,
        productTitle: product.title,
        variantId: variant.id,
        variantTitle: variant.title,
        options: variant.options.map((option) => ({ title: option.optionTitle, value: option.value })),
        thumbnail: entry.image ? { ...entry.image } : null,
        quantity: line.quantity,
        maxQuantity: lineLimit(entry),
        unitPrice: { ...price.amount },
        total: createMoney(price.amount.amount * line.quantity, price.amount.currencyCode),
        design: line.design ? toLineItemDesign(line.design, colorNameLookup(product)) : null,
      };
    });

    const [first] = items;
    if (!first) return { id: null, currencyCode: null, items: [], itemCount: 0, subtotal: null, total: null };
    const currencyCode = first.unitPrice.currencyCode;
    if (items.some((item) => item.unitPrice.currencyCode !== currencyCode)) {
      throw new StoreError("invalid_data", "Cart lines use different currencies");
    }
    const subtotal = createMoney(
      items.reduce((sum, item) => sum + item.total.amount, 0),
      currencyCode,
    );
    return {
      id: MOCK_CART_ID,
      currencyCode,
      items,
      itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotal,
      // Without shipping and discounts (stage 11) the total equals the line item value.
      total: { ...subtotal },
    };
  }

  function load(token: string | null): { state: MockCartState; notices: CartNotice[] } {
    const read = readMockCartState(token);
    const reconciled = reconcile(read.state);
    return { state: reconciled.state, notices: [...read.notices, ...reconciled.notices] };
  }

  function result(state: MockCartState, notices: CartNotice[]): CartResult {
    return { cart: buildCart(state), token: serializeMockCartState(state), notices };
  }

  function findLine(state: MockCartState, lineItemId: string): MockCartLine {
    const line = state.lines.find((candidate) => candidate.id === lineItemId);
    if (!line) throw new StoreError("not_found", `Cart line "${lineItemId}" not found`);
    return line;
  }

  function assertStock(entry: VariantEntry, quantity: number): void {
    assertQuantityLimit(quantity);
    if (entry.inventory !== null && quantity > entry.inventory) {
      throw new StoreError(
        "insufficient_inventory",
        `Variant "${entry.variant.id}" has ${entry.inventory} in stock, requested ${quantity}`,
      );
    }
  }

  return {
    persistence: "client",

    async retrieve(token) {
      const { state, notices } = load(token);
      return result(state, notices);
    },

    async addLineItem(token, input: CartAddition) {
      const { state, notices } = load(token);
      const entry = variants().get(input.variantId);
      if (!entry || entry.variant.price === null) {
        throw new StoreError("not_found", `Variant "${input.variantId}" is not available`);
      }
      const id = mockLineId(input.variantId, input.design?.designId ?? null);
      const existing = state.lines.find((line) => line.id === id);
      const quantity = (existing?.quantity ?? 0) + input.quantity;
      assertStock(entry, quantity);
      const lines = existing
        ? state.lines.map((line) => (line.id === id ? { ...line, quantity } : line))
        : [...state.lines, { id, variantId: input.variantId, quantity, design: input.design }];
      return result({ lines }, notices);
    },

    async updateLineItem(token, input) {
      const { state, notices } = load(token);
      const line = findLine(state, input.lineItemId);
      const entry = variants().get(line.variantId);
      if (!entry) throw new StoreError("not_found", `Variant "${line.variantId}" is not available`);
      assertStock(entry, input.quantity);
      const lines = state.lines.map((candidate) =>
        candidate.id === line.id ? { ...candidate, quantity: input.quantity } : candidate,
      );
      return result({ lines }, notices);
    },

    async removeLineItem(token, input) {
      const { state, notices } = load(token);
      findLine(state, input.lineItemId);
      return result({ lines: state.lines.filter((line) => line.id !== input.lineItemId) }, notices);
    },

    async clear() {
      return result(emptyMockCartState(), []);
    },
  };
}
