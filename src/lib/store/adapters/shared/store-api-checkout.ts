import { createMoney, toMinorUnits } from "../../money";
import type { CheckoutDetails, Region, ShippingAddress, ShippingOption } from "../../types";
import {
  asObject,
  readOptionalArray,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalObject,
  readOptionalString,
  readString,
  type JsonObject,
} from "../../validation";

/**
 * Mapping of checkout data in the Medusa Store API v2 shape to domain types:
 * region with countries, cart address, shipping options (`GET /store/shipping-options`).
 * The mocks imitate these responses, so both adapters use the same functions.
 *
 * Amounts — as across the whole layer — in the major units of the currency (assumption
 * described in `store-api-cart.ts`), converted to the smallest unit.
 */

export function mapStoreApiRegion(raw: unknown, path = "region"): Region {
  const region = asObject(raw, path);
  const countries = readOptionalArray(region, "countries", path).map((rawCountry, index) => {
    const countryPath = `${path}.countries[${index}]`;
    const country = asObject(rawCountry, countryPath);
    const code = readString(country, "iso_2", countryPath).toLowerCase();
    const name = readOptionalString(country, "display_name", countryPath) ?? readOptionalString(country, "name", countryPath) ?? code.toUpperCase();
    return { code, name };
  });
  return {
    id: readString(region, "id", path),
    name: readOptionalString(region, "name", path) ?? readString(region, "id", path),
    currencyCode: readString(region, "currency_code", path).toLowerCase(),
    countries: countries.sort((a, b) => a.name.localeCompare(b.name, "en")),
  };
}

/** Enabled payment providers from `region.payment_providers` (`is_enabled !== false`). */
export function readRegionPaymentProviderIds(raw: unknown, path = "region"): string[] {
  const region = asObject(raw, path);
  return readOptionalArray(region, "payment_providers", path).flatMap((rawProvider, index) => {
    const providerPath = `${path}.payment_providers[${index}]`;
    const provider = asObject(rawProvider, providerPath);
    return readOptionalBoolean(provider, "is_enabled", providerPath) === false ? [] : [readString(provider, "id", providerPath)];
  });
}

/**
 * Cart address → domain shipping address. An incomplete address (e.g. only the country
 * set by the backend when creating the cart) → `null`: the form
 * then shows empty fields instead of partial data.
 */
export function mapStoreApiAddress(raw: unknown, path = "shipping_address"): ShippingAddress | null {
  if (raw === null || raw === undefined) return null;
  const address = asObject(raw, path);
  const read = (key: string) => readOptionalString(address, key, path)?.trim() ?? null;
  const firstName = read("first_name");
  const lastName = read("last_name");
  const address1 = read("address_1");
  const city = read("city");
  const postalCode = read("postal_code");
  const countryCode = read("country_code")?.toLowerCase() ?? null;
  if (!firstName || !lastName || !address1 || !city || !postalCode || !countryCode) return null;
  return { firstName, lastName, address1, address2: read("address_2"), city, postalCode, countryCode, phone: read("phone") };
}

/** Body of `POST /store/carts/{id}` for contact data and the shipping address. */
export function detailsToStoreApi(details: CheckoutDetails): JsonObject {
  const address = details.shippingAddress;
  return {
    email: details.email,
    shipping_address: {
      first_name: address.firstName,
      last_name: address.lastName,
      address_1: address.address1,
      address_2: address.address2 ?? "",
      city: address.city,
      postal_code: address.postalCode,
      country_code: address.countryCode,
      phone: address.phone ?? "",
    },
  };
}

export interface StoreApiShippingOption {
  option: ShippingOption;
  priceType: "flat" | "calculated";
  insufficientInventory: boolean;
}

/**
 * Shipping option. Price: `amount` for `price_type: "flat"`; for `"calculated"`
 * the documentation considers the `amount` from the list unreliable — the price is supplied
 * by the caller (`calculatedAmount`, from `POST /store/shipping-options/{id}/calculate`),
 * and without it the option has no price and is unavailable.
 */
export function mapStoreApiShippingOption(
  raw: unknown,
  currencyCode: string,
  path: string,
  calculatedAmount?: number | null,
): StoreApiShippingOption {
  const source = asObject(raw, path);
  const priceType = readOptionalString(source, "price_type", path) === "calculated" ? "calculated" : "flat";
  const amount = priceType === "flat" ? readOptionalNumber(source, "amount", path) : (calculatedAmount ?? null);
  const type = readOptionalObject(source, "type", path);
  const description = type ? readOptionalString(type, "description", `${path}.type`) : null;
  const price = amount === null ? null : createMoney(toMinorUnits(amount, currencyCode), currencyCode);
  const insufficientInventory = readOptionalBoolean(source, "insufficient_inventory", path) === true;
  return {
    priceType,
    insufficientInventory,
    option: {
      id: readString(source, "id", path),
      name: readString(source, "name", path),
      description,
      price,
      available: price !== null && !insufficientInventory,
    },
  };
}

/** Service zone countries of the option (`service_zone.geo_zones[].country_code`) — filter in mock mode. */
export function readServiceZoneCountries(raw: unknown, path: string): string[] {
  const source = asObject(raw, path);
  const zone = readOptionalObject(source, "service_zone", path);
  if (!zone) return [];
  return readOptionalArray(zone, "geo_zones", `${path}.service_zone`).flatMap((rawGeo, index) => {
    const geoPath = `${path}.service_zone.geo_zones[${index}]`;
    const code = readOptionalString(asObject(rawGeo, geoPath), "country_code", geoPath);
    return code ? [code.toLowerCase()] : [];
  });
}
