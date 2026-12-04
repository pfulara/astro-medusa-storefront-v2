import type { CartAddition, CartResult, CartSource } from "../../contracts";
import { designToMetadata } from "../../cart/line-design";
import { assertQuantityLimit } from "../../cart/quantity";
import { isStoreError, StoreError } from "../../errors";
import type { Cart, CartNotice } from "../../types";
import { asObject, readOptionalString } from "../../validation";
import { mapStoreApiCart, readCartEnvelope } from "../shared/store-api-cart";
import { createMedusaClient, type MedusaClient, type MedusaClientConfig } from "./client";
import { createRegionResolver, type RegionResolver } from "./region";

/**
 * Cart via Medusa Store API v2. The backend is the source of truth for prices, totals
 * and stock; the adapter only passes operations through and maps the response.
 *
 * Endpoints used (verified against the Store API v2 documentation):
 * - `GET /store/regions` — the cart region, shared with the catalog (`region.ts`),
 * - `POST /store/carts` — create a cart with `region_id`,
 * - `GET /store/carts/{id}`,
 * - `POST /store/carts/{id}/line-items` — `{ variant_id, quantity, metadata }`,
 * - `POST /store/carts/{id}/line-items/{line_id}` — `{ quantity }`,
 * - `DELETE /store/carts/{id}/line-items/{line_id}`.
 * Deliberately NOT used: cart completion, payment collections / sessions,
 * shipping methods (stage 11) — the contract does not cover orders or payments.
 *
 * Merging line items: the documentation does not say whether Medusa merges line items
 * with different `metadata`. The adapter merges the same variant with the same design
 * itself (updating the quantity of the existing line item), so the result does not depend on
 * this backend heuristic.
 */

/** Cart fields with line item totals (available only after expanding `items`). */
const CART_FIELDS = "fields=*items";

const EXPIRED_NOTICE: CartNotice = {
  code: "cart_reset",
  message: "Your previous bag has expired, so a new one will be started.",
};

function emptyCart(): Cart {
  return { id: null, currencyCode: null, items: [], itemCount: 0, subtotal: null, total: null };
}

export function createMedusaCartSource(
  config: MedusaClientConfig,
  client: MedusaClient = createMedusaClient(config),
  regionId: RegionResolver = createRegionResolver(client),
): CartSource {
  async function fetchCart(cartId: string): Promise<Cart | null> {
    try {
      const raw = readCartEnvelope(
        await client.request("GET", `/store/carts/${encodeURIComponent(cartId)}?${CART_FIELDS}`),
        "GET /store/carts",
      );
      // A completed cart (order placed outside this storefront) accepts no changes.
      if (readOptionalString(raw, "completed_at", "cart") !== null) return null;
      return mapStoreApiCart(raw);
    } catch (error) {
      if (isStoreError(error) && error.code === "not_found") return null;
      throw error;
    }
  }

  async function current(token: string | null): Promise<{ cart: Cart | null; notices: CartNotice[] }> {
    if (token === null) return { cart: null, notices: [] };
    const cart = await fetchCart(token);
    return cart ? { cart, notices: [] } : { cart: null, notices: [EXPIRED_NOTICE] };
  }

  function ok(cart: Cart, notices: CartNotice[] = []): CartResult {
    return { cart, token: cart.id, notices };
  }

  function mapCartResponse(raw: unknown, operation: string): Cart {
    return mapStoreApiCart(readCartEnvelope(raw, operation));
  }

  async function requireCart(token: string | null, lineItemId: string): Promise<Cart> {
    const { cart } = await current(token);
    if (!cart?.id || !cart.items.some((item) => item.id === lineItemId)) {
      throw new StoreError("not_found", `Cart line "${lineItemId}" not found`);
    }
    return cart;
  }

  async function setQuantity(cartId: string, lineItemId: string, quantity: number): Promise<Cart> {
    return mapCartResponse(
      await client.request(
        "POST",
        `/store/carts/${encodeURIComponent(cartId)}/line-items/${encodeURIComponent(lineItemId)}?${CART_FIELDS}`,
        { quantity },
      ),
      "POST /store/carts/{id}/line-items/{line_id}",
    );
  }

  async function deleteLine(cartId: string, lineItemId: string): Promise<void> {
    const raw = await client.request(
      "DELETE",
      `/store/carts/${encodeURIComponent(cartId)}/line-items/${encodeURIComponent(lineItemId)}`,
    );
    const response = asObject(raw, "DELETE /store/carts/{id}/line-items/{line_id}");
    if (response["deleted"] !== true) throw new StoreError("backend_error", "Medusa did not confirm the line item removal");
  }

  return {
    persistence: "server",

    async retrieve(token) {
      const { cart, notices } = await current(token);
      return cart ? ok(cart, notices) : { cart: emptyCart(), token: null, notices };
    },

    async addLineItem(token, input: CartAddition) {
      const { cart, notices } = await current(token);
      const designId = input.design?.designId ?? null;
      const existing = cart?.items.find(
        (item) => item.variantId === input.variantId && (item.design?.designId ?? null) === designId,
      );
      if (cart?.id && existing) {
        const quantity = existing.quantity + input.quantity;
        assertQuantityLimit(quantity);
        return ok(await setQuantity(cart.id, existing.id, quantity), notices);
      }

      const item = {
        variant_id: input.variantId,
        quantity: input.quantity,
        ...(input.design ? { metadata: designToMetadata(input.design) } : {}),
      };
      if (cart?.id) {
        const raw = await client.request(
          "POST",
          `/store/carts/${encodeURIComponent(cart.id)}/line-items?${CART_FIELDS}`,
          item,
        );
        return ok(mapCartResponse(raw, "POST /store/carts/{id}/line-items"), notices);
      }
      // New cart with a line item in a single request; same region as in the catalog, sales channel — from the publishable key.
      const raw = await client.request("POST", `/store/carts?${CART_FIELDS}`, { region_id: await regionId(), items: [item] });
      return ok(mapCartResponse(raw, "POST /store/carts"), notices);
    },

    async updateLineItem(token, input) {
      const cart = await requireCart(token, input.lineItemId);
      if (!cart.id) throw new StoreError("not_found", "Cart not found");
      return ok(await setQuantity(cart.id, input.lineItemId, input.quantity));
    },

    async removeLineItem(token, input) {
      const cart = await requireCart(token, input.lineItemId);
      if (!cart.id) throw new StoreError("not_found", "Cart not found");
      await deleteLine(cart.id, input.lineItemId);
      // The DELETE response has no line item totals — we fetch the cart with expanded fields.
      const updated = await fetchCart(cart.id);
      if (!updated) throw new StoreError("backend_error", "Cart disappeared after removing a line item");
      return ok(updated);
    },

    async clear(token) {
      const { cart } = await current(token);
      if (!cart?.id) return { cart: emptyCart(), token: null, notices: [] };
      for (const item of cart.items) await deleteLine(cart.id, item.id);
      const updated = await fetchCart(cart.id);
      if (!updated) throw new StoreError("backend_error", "Cart disappeared after clearing it");
      return ok(updated);
    },
  };
}
