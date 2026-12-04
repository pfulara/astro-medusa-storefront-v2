import { MAX_LINE_QUANTITY } from "../../cart/limits";
import { readLineDesign, toLineItemDesign } from "../../cart/line-design";
import { StoreError } from "../../errors";
import { createMoney, toMinorUnits } from "../../money";
import type { Cart, CartLineItem, CartLineItemOption, Money } from "../../types";
import {
  asObject,
  isJsonObject,
  readInteger,
  readNumber,
  readOptionalArray,
  readOptionalNumber,
  readOptionalObject,
  readOptionalString,
  readString,
} from "../../validation";

/**
 * Mapping of a Medusa Store API v2 cart (`{ cart }` from `GET /store/carts/{id}`
 * with `fields=*items`) to domain types.
 *
 * Assumptions (the Store API documentation does not describe them unambiguously — to be
 * confirmed on a running instance):
 * - amounts are in the major units of the currency (like variant prices, `money.ts`);
 * - `cart.item_total` = line item value with tax after discounts (without shipping),
 *   `cart.total` = cart total; `item.total` = line item value.
 * If the backend does not return these fields, we report `invalid_data` — we do not compute
 * totals ourselves, because the backend is the source of truth.
 */

function money(amount: number, currencyCode: string): Money {
  return createMoney(toMinorUnits(amount, currencyCode), currencyCode);
}

function readOptionValues(item: Record<string, unknown>, path: string): CartLineItemOption[] {
  const raw = readOptionalObject(item, "variant_option_values", path);
  if (!raw) return [];
  return Object.entries(raw).flatMap(([title, value]) =>
    typeof value === "string" && value.trim().length > 0 ? [{ title, value }] : [],
  );
}

function mapLineItem(raw: unknown, currencyCode: string, path: string): CartLineItem {
  const item = asObject(raw, path);
  const id = readString(item, "id", path);
  const itemPath = `${path}[${id}]`;
  const quantity = readInteger(item, "quantity", itemPath);
  const unitPrice = money(readNumber(item, "unit_price", itemPath), currencyCode);
  const total = readOptionalNumber(item, "total", itemPath);
  if (total === null) throw new StoreError("invalid_data", `Invalid data at "${itemPath}.total": expected the line total`);

  const productTitle = readOptionalString(item, "product_title", itemPath) ?? readString(item, "title", itemPath);
  const thumbnailUrl = readOptionalString(item, "thumbnail", itemPath);
  const metadata = readOptionalObject(item, "metadata", itemPath);
  const design = readLineDesign(metadata);
  if (design.warning) console.warn(`[store] ${itemPath}.metadata: ${design.warning}`);

  return {
    id,
    productId: readString(item, "product_id", itemPath),
    productHandle: readOptionalString(item, "product_handle", itemPath),
    productTitle,
    variantId: readString(item, "variant_id", itemPath),
    variantTitle: readOptionalString(item, "variant_title", itemPath),
    options: readOptionValues(item, itemPath),
    thumbnail: thumbnailUrl
      ? { id: `${id}_thumbnail`, url: thumbnailUrl, alt: productTitle, rank: 0, width: null, height: null }
      : null,
    quantity,
    // Stock is not part of the line item — a store limit; the backend verifies the rest on change.
    maxQuantity: Math.max(MAX_LINE_QUANTITY, quantity),
    unitPrice,
    total: money(total, currencyCode),
    design: design.design ? toLineItemDesign(design.design) : null,
  };
}

export function mapStoreApiCart(raw: unknown, path = "cart"): Cart {
  const cart = asObject(raw, path);
  const currencyCode = readString(cart, "currency_code", path).toLowerCase();
  const items = readOptionalArray(cart, "items", path).map((item, index) =>
    mapLineItem(item, currencyCode, `${path}.items[${index}]`),
  );
  if (items.length === 0) {
    return { id: readString(cart, "id", path), currencyCode, items: [], itemCount: 0, subtotal: null, total: null };
  }
  const itemTotal = readOptionalNumber(cart, "item_total", path);
  const total = readOptionalNumber(cart, "total", path);
  if (itemTotal === null || total === null) {
    throw new StoreError("invalid_data", `Invalid data at "${path}": expected item_total and total`);
  }
  return {
    id: readString(cart, "id", path),
    currencyCode,
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal: money(itemTotal, currencyCode),
    total: money(total, currencyCode),
  };
}

/** Envelope `{ cart }` of a Store API response. */
export function readCartEnvelope(raw: unknown, path: string): Record<string, unknown> {
  const envelope = asObject(raw, path);
  const cart = envelope["cart"];
  if (!isJsonObject(cart)) throw new StoreError("invalid_data", `Invalid data at "${path}.cart": expected object`);
  return cart;
}
