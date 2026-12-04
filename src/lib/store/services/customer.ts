import type { StoreSources } from "../contracts";
import { collectReturns } from "../customer/returns";
import { StoreError } from "../errors";
import type {
  Customer,
  CustomerAddress,
  CustomerAddressInput,
  CustomerCredentials,
  CustomerOrder,
  CustomerOrderList,
  CustomerProfileInput,
  CustomerRegistrationInput,
  CustomerSession,
  OrderReturnSummary,
} from "../types";
import { getStoreSources } from "../factory";

/**
 * Customer account (stage 17) — the pages' only entry to `CustomerSource`.
 * Form data is validated earlier (`customer/validation.ts`); here
 * we guard identifiers from the URL / form and pagination.
 */

/** Orders per list page. */
export const ORDERS_PAGE_SIZE = 10;
/** How many recent orders the returns page browses (the Store API has no returns list). */
export const RETURNS_SCAN_LIMIT = 100;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

function assertId(id: string, label: string): void {
  if (!ID_PATTERN.test(id)) throw new StoreError("not_found", `Invalid ${label} id`);
}

export function customerAccountsAvailable(sources: StoreSources = getStoreSources()): boolean {
  return sources.customer.available;
}

export function signIn(credentials: CustomerCredentials, sources: StoreSources = getStoreSources()): Promise<CustomerSession> {
  return sources.customer.login(credentials);
}

export function signUp(input: CustomerRegistrationInput, sources: StoreSources = getStoreSources()): Promise<CustomerSession> {
  return sources.customer.register(input);
}

export function getCustomer(token: string, sources: StoreSources = getStoreSources()): Promise<Customer> {
  return sources.customer.getCustomer(token);
}

export function updateProfile(token: string, input: CustomerProfileInput, sources: StoreSources = getStoreSources()): Promise<Customer> {
  return sources.customer.updateProfile(token, input);
}

export function listAddresses(token: string, sources: StoreSources = getStoreSources()): Promise<CustomerAddress[]> {
  return sources.customer.listAddresses(token);
}

export function listAddressCountries(sources: StoreSources = getStoreSources()) {
  return sources.customer.listCountries();
}

export function saveAddress(
  token: string,
  addressId: string | null,
  input: CustomerAddressInput,
  sources: StoreSources = getStoreSources(),
): Promise<CustomerAddress[]> {
  if (addressId === null) return sources.customer.createAddress(token, input);
  assertId(addressId, "address");
  return sources.customer.updateAddress(token, addressId, input);
}

export function deleteAddress(token: string, addressId: string, sources: StoreSources = getStoreSources()): Promise<CustomerAddress[]> {
  assertId(addressId, "address");
  return sources.customer.deleteAddress(token, addressId);
}

/** Page number from `?page=` (from 1); invalid → 1. */
export function parsePage(value: string | null): number {
  const page = value && /^\d{1,4}$/.test(value) ? Number(value) : 1;
  return page >= 1 ? page : 1;
}

export function listOrders(token: string, page: number, sources: StoreSources = getStoreSources()): Promise<CustomerOrderList> {
  return sources.customer.listOrders(token, { limit: ORDERS_PAGE_SIZE, offset: (page - 1) * ORDERS_PAGE_SIZE });
}

export function getOrder(token: string, orderId: string, sources: StoreSources = getStoreSources()): Promise<CustomerOrder> {
  assertId(orderId, "order");
  return sources.customer.getOrder(token, orderId);
}

export async function listReturns(token: string, sources: StoreSources = getStoreSources()): Promise<OrderReturnSummary[]> {
  return collectReturns(await sources.customer.listOrdersWithItems(token, RETURNS_SCAN_LIMIT));
}

/**
 * Assigning the cart to the customer (after login / cart creation). An error does not
 * interrupt login or adding to the cart — the cart keeps working as a guest cart.
 */
export async function attachCartToCustomer(token: string, cartId: string, sources: StoreSources = getStoreSources()): Promise<boolean> {
  try {
    await sources.customer.attachCart(token, cartId);
    return true;
  } catch (error) {
    console.warn(`[account] cart could not be assigned to the customer: ${error instanceof StoreError ? error.code : "unexpected"}`);
    return false;
  }
}
