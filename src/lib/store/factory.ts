import regionsJson from "@/data/mock/regions.json";
import shippingOptionsJson from "@/data/mock/shipping-options.json";
import { createMedusaCartSource } from "./adapters/medusa/cart";
import { createMedusaCatalogSource } from "./adapters/medusa/catalog";
import { createMedusaClient } from "./adapters/medusa/client";
import { createMedusaCustomerSource } from "./adapters/medusa/customer";
import { createRegionResolver } from "./adapters/medusa/region";
import { createMedusaCheckoutSource } from "./adapters/medusa/checkout";
import { createMedusaMerchandisingSource } from "./adapters/medusa/merchandising";
import { createMedusaReviewsSource } from "./adapters/medusa/reviews";
import { createMockCartSource } from "./adapters/mock/cart";
import { createMockCatalogSource } from "./adapters/mock/catalog";
import { createMockCheckoutSource } from "./adapters/mock/checkout";
import { createMockCustomerSource } from "./adapters/mock/customer";
import { createMockMerchandisingSource } from "./adapters/mock/merchandising";
import { createMockReviewsSource } from "./adapters/mock/reviews";
import type { StoreConfig } from "./config";
import type { StoreSources } from "./contracts";
import { getStoreConfig } from "./env";

/**
 * Data source factory — the only place that knows which adapter corresponds
 * to a given mode. Pages and components use services (`services/`).
 */
export function createStoreSources(config: StoreConfig): StoreSources {
  if (config.mode === "medusa") {
    const clientConfig = { backendUrl: config.backendUrl, publishableKey: config.publishableKey };
    const client = createMedusaClient(clientConfig);
    // One region for catalog and cart prices.
    const region = createRegionResolver(client);
    const catalog = createMedusaCatalogSource(clientConfig, client, region);
    return {
      mode: "medusa",
      catalog,
      cart: createMedusaCartSource(clientConfig, client, region),
      checkout: createMedusaCheckoutSource(clientConfig),
      // Editorial content (no Store API equivalent) referencing the Medusa catalog.
      merchandising: createMedusaMerchandisingSource({ catalog }),
      reviews: createMedusaReviewsSource(),
      customer: createMedusaCustomerSource(client),
    };
  }

  const cart = createMockCartSource();
  return {
    mode: "mock",
    catalog: createMockCatalogSource(),
    cart,
    checkout: createMockCheckoutSource({ regions: regionsJson, shippingOptions: shippingOptionsJson, cart }),
    merchandising: createMockMerchandisingSource(),
    reviews: createMockReviewsSource(),
    customer: createMockCustomerSource(),
  };
}

let defaultSources: StoreSources | null = null;

/** Sources for the current environment configuration (created once per server process). */
export function getStoreSources(): StoreSources {
  defaultSources ??= createStoreSources(getStoreConfig());
  return defaultSources;
}
