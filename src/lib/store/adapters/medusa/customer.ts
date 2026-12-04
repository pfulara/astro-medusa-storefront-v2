import type { CustomerSource } from "../../contracts";
import { isStoreError, StoreError } from "../../errors";
import type { Country, CustomerAddress, CustomerSession } from "../../types";
import { asObject, isJsonObject, readOptionalNumber, readOptionalString } from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import { mapStoreApiRegion } from "../shared/store-api-checkout";
import {
  addressToStoreApi,
  mapStoreApiCustomer,
  mapStoreApiCustomerAddress,
  mapStoreApiOrder,
  mapStoreApiOrderSummary,
  readEnvelope,
} from "../shared/store-api-customer";
import type { MedusaClient } from "./client";

/**
 * Customer account via the Medusa Store API v2 and the Auth module (stage 17). Works on an
 * unmodified Medusa (`emailpass` provider, default configuration).
 *
 * Endpoints used (verified in the `@medusajs/medusa` 2.23.1 code):
 * - `POST /auth/customer/emailpass/register` — identity, registration token,
 * - `POST /auth/customer/emailpass` — login, customer JWT,
 * - `POST /store/customers` — create the customer (registration token),
 * - `GET` / `POST /store/customers/me` — profile,
 * - `GET` / `POST /store/customers/me/addresses`, `POST` / `DELETE …/{id}`,
 * - `GET /store/orders` — the customer's orders (Medusa filters by `customer_id` from the token),
 * - `GET /store/orders/{id}` — details; the endpoint does NOT require login, so
 *   we check order ownership ourselves (`customer_id`),
 * - `POST /store/carts/{id}/customer` — cart assignment (without an order),
 * - `GET /store/regions` — shipping countries (address book scope).
 *
 * Deliberately NOT used: creating returns (the Store API only has an endpoint that
 * creates and immediately confirms a return), order transfers, password reset (default
 * Medusa does not send e-mail), MFA or Medusa sessions (the session is a JWT in the storefront
 * cookie). Guard: `tests/cart/no-order-calls.test.ts`.
 */

const CUSTOMER_FIELDS = "fields=id,email,first_name,last_name,phone";
const ADDRESS_LIST = "/store/customers/me/addresses?limit=100";
/** Order list fields: statuses and line items (item count). */
const ORDER_LIST_FIELDS = "fields=%2Bpayment_status,%2Bfulfillment_status,*items&order=-created_at";
/** As above + line item return state (`items.detail`). */
const ORDER_RETURNS_FIELDS = "fields=%2Bpayment_status,%2Bfulfillment_status,*items,*items.detail&order=-created_at";
/** Default detail fields (line items with `detail`, address, shipping methods) + ownership and statuses. */
const ORDER_DETAIL_FIELDS = "fields=%2Bcustomer_id,%2Bpayment_status,%2Bfulfillment_status";

/**
 * Expiry time from the `exp` part of the JWT (ms). Without signature verification — Medusa
 * does that on every request; here the result is used only for the cookie `maxAge`.
 */
export function readJwtExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!isJsonObject(decoded)) return null;
    const exp = readOptionalNumber(decoded, "exp", "jwt");
    return exp === null ? null : exp * 1000;
  } catch {
    // Token in another format — the cookie gets the default lifetime.
    return null;
  }
}

function readToken(raw: unknown, operation: string): string {
  const body = asObject(raw, operation);
  if (body["mfa_required"] === true || body["verification_required"] === true) {
    // MFA / e-mail verification are disabled by default in Medusa; the storefront does not support them.
    throw new StoreError("not_implemented", `${operation}: Medusa requires MFA or verification, which the storefront does not support`);
  }
  const token = readOptionalString(body, "token", operation);
  if (!token) throw new StoreError("invalid_data", `${operation}: expected a token`);
  return token;
}

function session(token: string): CustomerSession {
  return { token, expiresAt: readJwtExpiry(token) };
}

export function createMedusaCustomerSource(client: MedusaClient): CustomerSource {
  const auth = (bearer: string) => ({ bearer });

  async function login(email: string, password: string): Promise<CustomerSession> {
    const raw = await client.request("POST", "/auth/customer/emailpass", { email, password });
    return session(readToken(raw, "POST /auth/customer/emailpass"));
  }

  async function getCustomer(token: string) {
    const raw = await client.request("GET", `/store/customers/me?${CUSTOMER_FIELDS}`, undefined, auth(token));
    return mapStoreApiCustomer(readEnvelope(raw, "customer", "GET /store/customers/me"));
  }

  async function listAddresses(token: string): Promise<CustomerAddress[]> {
    const raw = await client.request("GET", ADDRESS_LIST, undefined, auth(token));
    return readListEnvelope(raw, "addresses", "GET /store/customers/me/addresses").flatMap((address, index) => {
      const mapped = mapStoreApiCustomerAddress(address, `addresses[${index}]`);
      if (!mapped) console.warn(`[store] customer address #${index} is incomplete and is hidden`);
      return mapped ? [mapped] : [];
    });
  }

  function addressPath(addressId: string): string {
    return `/store/customers/me/addresses/${encodeURIComponent(addressId)}`;
  }

  return {
    available: true,

    login: ({ email, password }) => login(email, password),

    async register({ email, password, firstName, lastName }) {
      let registrationToken: string;
      try {
        const raw = await client.request("POST", "/auth/customer/emailpass/register", { email, password });
        registrationToken = readToken(raw, "POST /auth/customer/emailpass/register");
      } catch (error) {
        // 401 on registration = an identity with this e-mail already exists (the data is validated earlier).
        if (isStoreError(error) && error.code === "unauthorized") {
          throw new StoreError("account_exists", "Medusa: an identity with this email already exists", { cause: error });
        }
        throw error;
      }
      await client.request(
        "POST",
        `/store/customers?${CUSTOMER_FIELDS}`,
        { email, first_name: firstName, last_name: lastName },
        auth(registrationToken),
      );
      // The registration token has no actor (customer) — we log in to get the proper one.
      return login(email, password);
    },

    getCustomer,

    async updateProfile(token, input) {
      const raw = await client.request(
        "POST",
        `/store/customers/me?${CUSTOMER_FIELDS}`,
        { first_name: input.firstName, last_name: input.lastName, phone: input.phone },
        auth(token),
      );
      return mapStoreApiCustomer(readEnvelope(raw, "customer", "POST /store/customers/me"));
    },

    listAddresses,

    async createAddress(token, input) {
      await client.request("POST", "/store/customers/me/addresses", addressToStoreApi(input), auth(token));
      return listAddresses(token);
    },

    async updateAddress(token, addressId, input) {
      await client.request("POST", addressPath(addressId), addressToStoreApi(input), auth(token));
      return listAddresses(token);
    },

    async deleteAddress(token, addressId) {
      const raw = asObject(await client.request("DELETE", addressPath(addressId), undefined, auth(token)), "DELETE address");
      if (raw["deleted"] !== true) throw new StoreError("backend_error", "Medusa did not confirm the address removal");
      return listAddresses(token);
    },

    async listCountries() {
      const raw = await client.request("GET", "/store/regions?fields=id,name,currency_code,*countries&limit=50");
      const countries = new Map<string, Country>();
      readListEnvelope(raw, "regions", "GET /store/regions").forEach((region, index) => {
        for (const country of mapStoreApiRegion(region, `regions[${index}]`).countries) countries.set(country.code, country);
      });
      return [...countries.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
    },

    async listOrders(token, { limit, offset }) {
      const raw = await client.request("GET", `/store/orders?${ORDER_LIST_FIELDS}&limit=${limit}&offset=${offset}`, undefined, auth(token));
      const body = asObject(raw, "GET /store/orders");
      const orders = readListEnvelope(raw, "orders", "GET /store/orders").map((order, index) =>
        mapStoreApiOrderSummary(order, `orders[${index}]`),
      );
      return { orders, count: readOptionalNumber(body, "count", "GET /store/orders") ?? orders.length, limit, offset };
    },

    async listOrdersWithItems(token, limit) {
      const raw = await client.request("GET", `/store/orders?${ORDER_RETURNS_FIELDS}&limit=${limit}&offset=0`, undefined, auth(token));
      return readListEnvelope(raw, "orders", "GET /store/orders").map((order, index) => mapStoreApiOrder(order, `orders[${index}]`));
    },

    async getOrder(token, orderId) {
      // Customer first: it verifies the session before anything about the order reaches the page.
      const customer = await getCustomer(token);
      const raw = await client.request("GET", `/store/orders/${encodeURIComponent(orderId)}?${ORDER_DETAIL_FIELDS}`);
      const order = readEnvelope(raw, "order", "GET /store/orders/{id}");
      // A guest's or another customer's order — 404, without confirming it exists.
      if (readOptionalString(order, "customer_id", "order") !== customer.id) {
        throw new StoreError("not_found", "Order does not belong to the signed-in customer");
      }
      return mapStoreApiOrder(order);
    },

    async attachCart(token, cartId) {
      await client.request("POST", `/store/carts/${encodeURIComponent(cartId)}/customer`, {}, auth(token));
    },
  };
}
