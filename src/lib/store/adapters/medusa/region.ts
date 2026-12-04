import { StoreError } from "../../errors";
import { isJsonObject } from "../../validation";
import { readListEnvelope } from "../shared/store-api";
import type { MedusaClient } from "./client";

/**
 * Shared region selection for the Medusa catalog and cart (stage 16). Catalog prices
 * (`calculated_price`) and the cart must come from the same region — otherwise
 * in a store with several regions the price on the product page and in the cart could
 * differ.
 *
 * Region = the first from `GET /store/regions`. The Store API does not expose the
 * store's default region, and region selection by the customer (a
 * multi-currency store) is out of scope. The result is cached (an error is not).
 */

export type RegionResolver = () => Promise<string>;

const REGION_TTL_MS = 60_000;

export function createRegionResolver(client: MedusaClient, ttlMs = REGION_TTL_MS): RegionResolver {
  let entry: { value: Promise<string>; expiresAt: number } | null = null;

  async function load(): Promise<string> {
    const raw = await client.request("GET", "/store/regions?fields=id&limit=50");
    const regions = readListEnvelope(raw, "regions", "GET /store/regions");
    const first = regions[0];
    if (!isJsonObject(first) || typeof first["id"] !== "string") {
      throw new StoreError("invalid_data", "Medusa has no region — prices cannot be calculated");
    }
    if (regions.length > 1) {
      console.warn(`[store] Medusa has ${regions.length} regions — the storefront uses the first one (${first["id"]})`);
    }
    return first["id"];
  }

  return () => {
    const now = Date.now();
    if (entry && now < entry.expiresAt) return entry.value;
    const value = load();
    const current = { value, expiresAt: now + ttlMs };
    entry = current;
    value.catch(() => {
      if (entry === current) entry = null;
    });
    return value;
  };
}
