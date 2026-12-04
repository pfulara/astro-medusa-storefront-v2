# FORME storefront mock data

Demo merchandising and catalog data for the Astro sneaker storefront.

## Files

- `products.json` — 13 products (12 sneakers with color/size options and a single-variant Care Kit accessory), gallery images, categories, variants and illustrative calculated prices.
- `categories.json` — four product categories.
- `collections.json` — New Arrivals, Everyday Essentials, Best Sellers and Trail Series.
- `promotions.json` — homepage/site merchandising campaigns and a sample welcome offer.
- `homepage.json` — hero content and ordered homepage sections.
- `reviews.json` — sample product reviews.
- `regions.json` — one demo region (PLN; Poland, Czechia, Germany, Lithuania, Slovakia) with payment provider ids, shaped like Medusa regions.
- `shipping-options.json` — four shipping options shaped like `GET /store/shipping-options`; `service_zone.geo_zones` lists the countries each option serves, and one option is unavailable (`insufficient_inventory: true`). The `currency_code` field is mock-only: Medusa prices options in the cart currency.

## Medusa.js v2 compatibility

The catalog files are shaped to resemble Medusa Store API storefront responses. Product objects use fields such as `id`, `title`, `handle`, `description`, `thumbnail`, `images`, `options`, `variants` and `categories`; variant storefront prices are represented under `calculated_price`.

This is **storefront mock data**, not a Medusa Admin API import/export. In a live Medusa integration:
- use the Store API and request the fields needed by the storefront;
- calculated variant prices depend on region/currency and pricing context;
- real promotion eligibility and discount amounts should be calculated by Medusa in cart context;
- collections are Medusa product collections, while `homepage.json` and `promotions.json` are custom storefront merchandising content (typically managed through a CMS or custom module), not standard Medusa product response resources.

## Demo content notes

- Brand: FORME (fictional).
- Prices are illustrative PLN values.
- Shoe photos are local project files (`/images/...` → `src/assets/images/...`, see `src/lib/images.ts`). The Care Kit, hero and campaign images still use Unsplash URLs; replace them with licensed assets before production. The license of the shoe photos and models has to be confirmed.
- Product `metadata` includes demo-only merchandising/customizer hints.
- `model_3d` is the model identifier `/models/sneakers/<handle>.glb` (file in `private/models/sneakers/`, served only through signed `/api/models/…` links) for the 12 shoes and is `null` for the Care Kit. Model-to-product mapping: `src/data/models/manifest.json`.
- Promotion copy is demonstrative. The welcome code is not backed by a real discount until configured in Medusa.

## Suggested placement

Copy the JSON files into `src/data/mock/`. Keep custom homepage and merchandising content behind the same repository/service abstraction as catalog data so the UI does not depend on the JSON files directly.
