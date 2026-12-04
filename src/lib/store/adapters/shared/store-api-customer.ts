import { readLineDesign, toLineItemDesign } from "../../cart/line-design";
import { StoreError } from "../../errors";
import { createMoney, toMinorUnits } from "../../money";
import type {
  Customer,
  CustomerAddress,
  CustomerAddressInput,
  CustomerOrder,
  CustomerOrderSummary,
  Money,
  OrderFulfillmentStatus,
  OrderLineItem,
  OrderLineReturn,
  OrderPaymentStatus,
  OrderStatus,
  PlacedOrder,
} from "../../types";
import {
  asObject,
  readInteger,
  readNumber,
  readOptionalArray,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalObject,
  readOptionalString,
  readString,
  type JsonObject,
} from "../../validation";
import { mapStoreApiAddress } from "./store-api-checkout";

/**
 * Mapping of customer account data in the Medusa Store API v2 shape (stage 17):
 * `{ customer }`, addresses (`/store/customers/me/addresses`) and orders
 * (`/store/orders`). Amounts — as across the whole layer — in the major units of the
 * currency, converted to the smallest unit.
 *
 * Statuses are read narrowly: an unknown value (e.g. a new status in a later
 * Medusa version) → `unknown`, instead of failing the whole page.
 */

const ORDER_STATUSES: readonly OrderStatus[] = ["pending", "completed", "canceled", "requires_action", "archived", "draft"];
const FULFILLMENT_STATUSES: readonly OrderFulfillmentStatus[] = [
  "not_fulfilled",
  "partially_fulfilled",
  "fulfilled",
  "partially_shipped",
  "shipped",
  "partially_delivered",
  "delivered",
  "canceled",
];
const PAYMENT_STATUSES: readonly OrderPaymentStatus[] = [
  "not_paid",
  "awaiting",
  "authorized",
  "partially_authorized",
  "captured",
  "partially_captured",
  "partially_refunded",
  "refunded",
  "canceled",
  "requires_action",
];

function readStatus<T extends string>(source: JsonObject, key: string, allowed: readonly T[], path: string): T | "unknown" {
  const value = readOptionalString(source, key, path);
  return allowed.find((candidate) => candidate === value) ?? "unknown";
}

function money(amount: number, currencyCode: string): Money {
  return createMoney(toMinorUnits(amount, currencyCode), currencyCode);
}

function optionalMoney(source: JsonObject, key: string, currencyCode: string, path: string): Money {
  return money(readOptionalNumber(source, key, path) ?? 0, currencyCode);
}

/** Envelope `{ <key>: {...} }` of a Store API response. */
export function readEnvelope(raw: unknown, key: string, path: string): JsonObject {
  const value = asObject(raw, path)[key];
  return asObject(value, `${path}.${key}`);
}

export function mapStoreApiCustomer(raw: unknown, path = "customer"): Customer {
  const customer = asObject(raw, path);
  return {
    id: readString(customer, "id", path),
    email: readString(customer, "email", path),
    firstName: readOptionalString(customer, "first_name", path),
    lastName: readOptionalString(customer, "last_name", path),
    phone: readOptionalString(customer, "phone", path),
  };
}

/**
 * Address-book address. An incomplete address (Medusa does not require the fields, and the address may have been created
 * outside this storefront) → `null`: it cannot be used in Checkout.
 */
export function mapStoreApiCustomerAddress(raw: unknown, path: string): CustomerAddress | null {
  const source = asObject(raw, path);
  const address = mapStoreApiAddress(source, path);
  if (!address) return null;
  return {
    ...address,
    id: readString(source, "id", path),
    name: readOptionalString(source, "address_name", path),
    isDefaultShipping: readOptionalBoolean(source, "is_default_shipping", path) === true,
  };
}

/** Body of `POST /store/customers/me/addresses[/{id}]`. */
export function addressToStoreApi(input: CustomerAddressInput): JsonObject {
  return {
    address_name: input.name ?? "",
    first_name: input.firstName,
    last_name: input.lastName,
    address_1: input.address1,
    address_2: input.address2 ?? "",
    city: input.city,
    postal_code: input.postalCode,
    country_code: input.countryCode,
    phone: input.phone ?? "",
    is_default_shipping: input.isDefaultShipping,
  };
}

function readDisplayId(order: JsonObject, path: string): string {
  const custom = readOptionalString(order, "custom_display_id", path);
  if (custom) return custom;
  const displayId = readOptionalNumber(order, "display_id", path);
  return displayId === null ? readString(order, "id", path) : `#${displayId}`;
}

function readLineReturns(item: JsonObject, path: string): OrderLineReturn {
  const detail = readOptionalObject(item, "detail", path);
  if (!detail) return { requested: 0, received: 0, dismissed: 0 };
  const quantity = (key: string) => readOptionalNumber(detail, key, `${path}.detail`) ?? 0;
  return {
    requested: quantity("return_requested_quantity"),
    received: quantity("return_received_quantity"),
    dismissed: quantity("return_dismissed_quantity") + quantity("written_off_quantity"),
  };
}

function mapOrderLine(raw: unknown, currencyCode: string, path: string): OrderLineItem {
  const item = asObject(raw, path);
  const id = readString(item, "id", path);
  const itemPath = `${path}[${id}]`;
  const quantity = readInteger(item, "quantity", itemPath);
  const unitPrice = readNumber(item, "unit_price", itemPath);
  const productTitle = readOptionalString(item, "product_title", itemPath) ?? readString(item, "title", itemPath);
  const thumbnailUrl = readOptionalString(item, "thumbnail", itemPath);
  const design = readLineDesign(readOptionalObject(item, "metadata", itemPath));
  if (design.warning) console.warn(`[store] ${itemPath}.metadata: ${design.warning}`);
  const total = readOptionalNumber(item, "total", itemPath);

  return {
    id,
    productTitle,
    productHandle: readOptionalString(item, "product_handle", itemPath),
    variantTitle: readOptionalString(item, "variant_title", itemPath),
    thumbnail: thumbnailUrl
      ? { id: `${id}_thumbnail`, url: thumbnailUrl, alt: productTitle, rank: 0, width: null, height: null }
      : null,
    quantity,
    unitPrice: money(unitPrice, currencyCode),
    // `total` needs line item total fields; without them — unit price × quantity (history display only).
    total: total === null ? createMoney(toMinorUnits(unitPrice, currencyCode) * quantity, currencyCode) : money(total, currencyCode),
    design: design.design ? toLineItemDesign(design.design) : null,
    returns: readLineReturns(item, itemPath),
  };
}

function mapSummary(order: JsonObject, currencyCode: string, path: string, items: readonly unknown[]): CustomerOrderSummary {
  const createdAt = readString(order, "created_at", path);
  if (Number.isNaN(Date.parse(createdAt))) throw new StoreError("invalid_data", `Invalid data at "${path}.created_at": expected ISO date`);
  return {
    id: readString(order, "id", path),
    displayId: readDisplayId(order, path),
    createdAt,
    status: readStatus(order, "status", ORDER_STATUSES, path),
    fulfillmentStatus: readStatus(order, "fulfillment_status", FULFILLMENT_STATUSES, path),
    paymentStatus: readStatus(order, "payment_status", PAYMENT_STATUSES, path),
    total: money(readNumber(order, "total", path), currencyCode),
    itemCount: items.reduce<number>((sum, item, index) => sum + readInteger(asObject(item, `${path}.items[${index}]`), "quantity", `${path}.items[${index}]`), 0),
  };
}

export function mapStoreApiOrderSummary(raw: unknown, path: string): CustomerOrderSummary {
  const order = asObject(raw, path);
  const currencyCode = readString(order, "currency_code", path).toLowerCase();
  return mapSummary(order, currencyCode, path, readOptionalArray(order, "items", path));
}

/** Order ID and number from the cart completion response (stage 18). */
export function mapStoreApiPlacedOrder(raw: unknown, path = "order"): PlacedOrder {
  const order = asObject(raw, path);
  return { id: readString(order, "id", path), displayId: readDisplayId(order, path) };
}

export function mapStoreApiOrder(raw: unknown, path = "order"): CustomerOrder {
  const order = asObject(raw, path);
  const currencyCode = readString(order, "currency_code", path).toLowerCase();
  const rawItems = readOptionalArray(order, "items", path);
  const shippingMethods = readOptionalArray(order, "shipping_methods", path).flatMap((rawMethod, index) => {
    const name = readOptionalString(asObject(rawMethod, `${path}.shipping_methods[${index}]`), "name", `${path}.shipping_methods[${index}]`);
    return name ? [name] : [];
  });
  return {
    ...mapSummary(order, currencyCode, path, rawItems),
    email: readOptionalString(order, "email", path),
    items: rawItems.map((item, index) => mapOrderLine(item, currencyCode, `${path}.items[${index}]`)),
    shippingAddress: mapStoreApiAddress(order["shipping_address"], `${path}.shipping_address`),
    shippingMethods,
    subtotal: optionalMoney(order, "item_total", currencyCode, path),
    shippingTotal: optionalMoney(order, "shipping_total", currencyCode, path),
    taxTotal: optionalMoney(order, "tax_total", currencyCode, path),
    discountTotal: optionalMoney(order, "discount_total", currencyCode, path),
  };
}
