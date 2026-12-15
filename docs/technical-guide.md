# Technical documentation — FORME Sneaker Store

> Architecture details, design decisions and conventions. Installation and connecting Medusa: [README](../README.md).

A modern sneaker storefront with an interactive 3D viewer and shoe appearance customization. The project is built as a demo store that runs standalone on local JSON data or can use Medusa.js v2 as its e-commerce backend.

**Key feature:** Medusa is not required to run the project. If `BACKEND_URL` and `PUBLISHABLE_KEY` are not both set in the environment, the application automatically uses mock data and simulated services.

> In `mock` mode the project covers the shopping path up to the Checkout screen and does not place orders. In `medusa` mode Checkout places an order through a payment provider from the region (stage 18). The storefront does not collect card data, capture payments or redirect to a payment operator.

## Project status

Completed stages: **01 — Project foundation**, **02 — Design system**, **03 — Store data layer** (catalog, merchandising, reviews; mock mode), **04 — Homepage**, **05 — Product listing / Explore** (search, filters, sorting, pagination, collections; `@astrojs/node` adapter) **06 — Product details** (`/products/[handle]`: gallery, variants, price, availability, SEO) **07 — 3D assets pipeline** (12 GLB models, typed contract and automatic quality checks; `docs/3d-assets.md`) **08 — 3D viewer** (Three.js loaded on demand, Photos | 3D switch on the product page, photo fallback) **09 — Sneaker customizer** (shoe zone colors, presets, reset, serializable design with `designId`) **10 — Cart** (cart in both modes, 3D design on the line item, `/cart`, drawer after adding) **11 — Checkout** (`/checkout`: details, address, delivery, payment presentation, summary — no order and no payment) **12 — Quality assurance** (Playwright E2E tests in both modes, Checkout boundary audit, responsiveness, accessibility, performance, SEO; report: [`docs/qa-report.md`](qa-report.md)), **13 — Protected model delivery** (GLB outside `public/`, signed `/api/models/…` URLs) **14 — Model transfer optimization** (part A: brotli/gzip precompression and `Accept-Encoding` negotiation; geometry simplification postponed — `docs/3d-assets.md`, section 5) **15 — Medusa catalog** (catalog, homepage and the path to Checkout run on the Medusa Store API; section "Medusa mode — trade-offs") **16 — Starter for plain Medusa** (3D models from a URL in `metadata.model_3d`, automatic zone configuration and default palette, Draco, homepage resilient to a fresh store, shared region, category images; section "Quick start with Medusa") and **17 — Customer account** (login, registration, orders, returns overview, profile, addresses, logged-in customer Checkout; `medusa` mode only; section "Customer account") and **18 — Order placement** (order in Medusa with the default payment provider and shipping, confirmation page; `medusa` mode only; section "Order placement").

**Verification status:** `mock` mode — verified (unit tests + E2E). `medusa` mode — catalog, cart and checkout verified by contract tests (Store API HTTP mock), E2E with an unavailable backend (error with no fallback to mocks) and manually on a local Medusa 2.23 (stages 15–16: catalog, cart, checkout, 3D models from a URL, Draco).

## Main features

- Store homepage.
- Product catalog, categories and collections.
- Search, filtering, sorting and pagination.
- Product detail pages with variants.
- Photo gallery and 3D model viewer.
- Customizer for shoe part colors.
- Saving the configuration and attaching it to a cart line item.
- Cart with a price summary.
- Checkout with customer details, address, delivery and payment method selection; in `medusa` mode, order placement and a confirmation page.
- `mock` mode without a backend.
- `medusa` mode once the backend configuration is set.

## Out of scope

This version does not implement:

- orders in `mock` mode,
- card data in the storefront, payment capture and refunds,
- redirects to payment operators,
- an admin dashboard,
- customer accounts in mock mode, password reset, return requests and MFA (customer account in `medusa` mode — stage 17).

In `mock` mode Checkout is the last screen of the demo: the user can fill in the details and review the summary, but cannot place an order. In `medusa` mode the last step is "Place order" and the confirmation page.

## Tech stack

| Area | Technology |
|---|---|
| Framework and routing | Astro |
| Language | TypeScript |
| Styling | Tailwind CSS 4 |
| 3D graphics | Three.js |
| E-commerce backend | Medusa.js v2 — optional |
| Demo data | Local JSON |

We prefer native Astro components and TypeScript. Three.js is used directly; no additional UI framework or 3D wrapper is required at the start.

## Two operating modes

The application selects its data source based on environment variables.

### Mock mode

Starts when at least one of the required variables is missing:

- `BACKEND_URL`
- `PUBLISHABLE_KEY`

In this mode:

- products, categories and collections come from JSON files,
- variants, prices and availability come from local data,
- the cart is handled by the mock service,
- delivery and Checkout preparation are simulated,
- no running Medusa backend is required.

### Medusa mode

Starts only when both variables are set and non-empty.

| `BACKEND_URL` | `PUBLISHABLE_KEY` | Selected mode |
|---|---|---|
| Set | Set | `medusa` |
| Missing / empty | Set or missing | `mock` |
| Set | Missing / empty | `mock` |
| Missing / empty | Missing / empty | `mock` |

If `medusa` mode has been selected but the backend is unavailable or returns an error, the application shows an error. **It does not automatically switch to mocks.** This behavior avoids mixing demo data with real backend data.

In `medusa` mode products, prices, stock levels, categories, collections, the cart and checkout come from the Medusa Store API. Details and limitations — section "Medusa mode — trade-offs".

### Quick start with Medusa (stage 16)

The storefront works with an **unmodified** Medusa v2 — no code, modules or `medusa-config.ts` changes on the backend side.

1. In the storefront `.env` set `BACKEND_URL` (the Medusa address) and `PUBLISHABLE_KEY` (Settings → Publishable API Keys). Optionally `MODEL_URL_SECRET` (section below).
2. In the Medusa admin dashboard prepare:
   - a **region** with the currency in which prices should be shown — the storefront calculates prices and creates the cart in the **first** region from `/store/regions` (one region for the catalog and the cart),
   - a **sales channel** linked to the publishable key, and products in that channel,
   - **published** products, with **prices in the region currency** and stock levels (a location with a shipping option in the region — needed in Checkout),
   - images through the product **Media** (first / thumbnail = product card),
   - categories and collections (optional).
3. Set the rest in the native **Metadata** editor:

| Entity | Key | Value |
|---|---|---|
| product | `model_3d` | file URL `https://…/model.glb` (any public hosting: S3, Supabase Storage, CDN; `http://` only on the host from `BACKEND_URL`) or a local key `/models/sneakers/…` |
| product | `customizer` | JSON `{ "zoneColors": …, "presets": … }` (optional — without it the default palette is used) |
| product | `brand` | text (optional) |
| category | `image`, `image_alt` | URL of the category tile image (`https://…` or `/images/…`) and its description (optional; without it the thumbnail of the first product) |
| collection | `description` | description (optional) |
| collection | `product_ids` | list of product IDs (optional; without it the native product-to-collection assignment) |

4. **Editorial content** (hero, homepage sections, banners, the promo code in the announcement bar — e.g. `FIRSTSTEP10`) lives in `src/data/mock/homepage.json` and `promotions.json`. The Store API does not expose content or promotions, so the storefront will not check whether the code exists in Medusa — **review these files before launching the store**. A collection section that does not exist in Medusa and a campaign with no existing product are skipped (log entry); when no collection section resolves, the homepage shows an automatic "Latest" section with the newest products. Links in the content (e.g. the hero CTA to `/collections/new-arrivals`) should also be adjusted to your own collections.

Model 3D from a URL: GLB file ≤ 64 MB, plain geometry, meshopt or Draco (not KTX2 / Basis). Meshes named per the convention `Upper`, `Sole`, `Midsole`, `Laces`, `Tongue`, `Logo`, `Accent(s)` enable the customizer; other names give a 3D preview without the customizer. Details: section "Remote models" and [`docs/3d-assets.md`](3d-assets.md).

## Environment configuration

Copy the example environment file:

```bash
cp .env.example .env
```

Leave the values empty by default:

```env
# Medusa Store API configuration.
# Leave both values empty to use local mock data.
BACKEND_URL=
PUBLISHABLE_KEY=
```

To switch the application to Medusa, fill in both values:

```env
BACKEND_URL=http://localhost:9000
PUBLISHABLE_KEY=your_medusa_publishable_key
```

`PUBLISHABLE_KEY` must be a publishable-type key created in Medusa and assigned to the appropriate Sales Channel. Do not use an admin key or an administrator token in the storefront.

The variables have no `PUBLIC_` prefix. Read them in Astro server code. The publishable key is intended for the Store API and is not an admin secret, but environment configuration should not be exposed unnecessarily. If the architecture requires browser requests, expose only the necessary, public values.

### `MODEL_URL_SECRET` (3D models)

An optional secret for signing 3D model URLs (stage 13, section "Access to model files"). It does not affect mode selection. Without it the store works normally: the server generates a random secret at startup and prints a warning once. Model links issued before a restart or by another instance then return 403, and the viewer shows a message and the gallery. In production set a long, random value, the same for all instances:

```env
MODEL_URL_SECRET=<e.g. the output of openssl rand -base64 48>
```

### `SITE_URL` (SEO)

An optional public store address, e.g. `https://shop.example.com`. It sets `site` in `astro.config.mjs` and is the only source of absolute URLs: canonical, `og:url`, `og:image`, JSON-LD structured data and `sitemap.xml`. Read at build / startup time (a change requires a rebuild). Without it the store works normally, but absolute URLs are omitted and `/sitemap.xml` returns 404. It does not affect the store mode. **Set it before deployment** — details in the "SEO" section.

```env
SITE_URL=https://shop.example.com
```

## Running the project

Requirements: **Node.js 22.23.4 or newer** (even-numbered / LTS version; an Astro 7 requirement) and npm.

```bash
# Install dependencies
npm install

# Development server (http://localhost:4321 by default)
npm run dev

# Type checking and .astro file diagnostics (astro check)
npm run check

# Unit and contract tests (Vitest, tests/**/*.test.ts files)
npm run test

# E2E tests (Playwright, e2e/**/*.spec.ts) — builds the project and starts two servers:
# mock mode and medusa mode with an unreachable backend. Medusa is NOT required.
# One-time: npx playwright install chromium
npm run test:e2e

# Production build (output in dist/). The prebuild step (`npm run models:compress`)
# writes .glb.br / .glb.gz variants next to the models — build artifacts, not in git.
npm run build

# Manual precompression of 3D models (e.g. after replacing a GLB) + a raw/gz/br size table
npm run models:compress

# Preview the build (Node server from the adapter; stop with: npx astro preview stop)
npm run preview

# Production run after the build (Node standalone adapter)
HOST=0.0.0.0 PORT=4321 node dist/server/entry.mjs
```

You do not need Medusa to run mock mode. Just leave `BACKEND_URL` and `PUBLISHABLE_KEY` empty.

### Technical decisions of stage 01

- **Tailwind CSS 4** is wired in through the official Vite plugin `@tailwindcss/vite` in `astro.config.mjs`. Style entry point: `src/styles/global.css` (`@import "tailwindcss";`), imported in `src/layouts/BaseLayout.astro`. We do not use `@astrojs/tailwind` (the Tailwind 3 path) or `tailwind.config.*`.
- **TypeScript** extends the `astro/tsconfigs/strict` preset. Import alias: `@/*` → `src/*`.
- **TypeScript 6.x** is deliberately pinned (`^6.0.3`): `@astrojs/check` requires `typescript ^5 || ^6` and does not yet support TypeScript 7.
- **Tests** live in the `tests/` directory (not in `src/pages/`, where Astro would treat `.ts` files as endpoints). Vitest uses `getViteConfig` from `astro/config`, and `.astro` components are rendered by the experimental Container API.
- **Rendering and hosting (decision from stage 05).** The `@astrojs/node` adapter in `standalone` mode — hosting-neutral (VPS, Docker, any Node hosting). `output` stays at the default, and pages with store data (`/`, `/explore`, `/collections/[handle]`, `/products/[handle]`) declare `prerender = false` and are rendered on demand — so the `mock`/`medusa` mode is read from env **at runtime**, consistently for all pages (one build works in both modes). Pages without store data (style guide, 404) are prerendered. Images on on-demand pages are optimized by the `/_image` endpoint (local assets from `src/assets` or a source from Unsplash fetched by the server; the browser does not connect to an external host). By default the adapter enables sessions with a file store — the project does not use them.

## Design system

Preview of all tokens and components: **`/style-guide`** (e.g. `http://localhost:4321/style-guide`). The page works without a backend, is not linked in the navigation and has `noindex`.

**Visual direction:** editorial / studio — a warm "paper" white, near-black "ink", warm grays and one sparingly used accent ("signal", orange). Large, compact heading typography, lots of space, small radii, pill-shaped buttons.

### Tokens

Tokens are defined in `src/styles/tokens.css` through Tailwind CSS 4 `@theme` and are available as CSS variables and classes:

| Area | Tokens / classes |
|---|---|
| Colors | `bg`, `surface`, `surface-muted`, `fg`, `fg-muted`, `border`, `border-strong`, `accent`, `accent-hover`, `on-accent`, `inverse`, `on-inverse`, `on-inverse-muted`, `danger`, `success`, `focus` (e.g. `bg-surface`, `text-fg-muted`) |
| Typography | `text-wordmark` (footer wordmark), `text-display`, `text-h1`…`text-h4`, `text-lead`, `text-body`, `text-body-sm`, `text-caption` (with an assigned line-height, weight and tracking); `tracking-tight`/`wide`/`eyebrow`; `font-sans`/`font-display` |
| Spacing | default Tailwind scale (`--spacing: 0.25rem`) + `px-gutter`, `py-section`, `py-section-compact`, `h-header`, `min-h-hero`, `min-h-campaign` |
| Containers | `max-w-prose` (42rem), `max-w-drawer` (26rem), `max-w-content` (80rem), `max-w-wide` (96rem) |
| Radii / shadows | `rounded-sm`/`md`/`lg`/`xl` (+ `rounded-full`), `shadow-sm`/`md`/`lg`/`overlay` |
| Layers | `z-(--z-header)`, `z-(--z-overlay)`, `z-(--z-skip-link)` |
| Breakpoints | Tailwind defaults: `sm` 40rem, `md` 48rem, `lg` 64rem, `xl` 80rem, `2xl` 96rem |

**Rules:**

- The default Tailwind color palette and the text size, tracking, radius and shadow scales are **disabled** (`--color-*: initial` etc.). Classes like `bg-red-500` or `text-4xl` do not exist — use semantic tokens.
- Do not use arbitrary values (`p-[13px]`, `#hex`) in components. A missing value = a new token in `tokens.css`.
- The raw palette (`--palette-*`) lives in `:root` and does not generate classes — dark mode can be added later by overriding it under a single selector.

**Contrast (WCAG AA, verified by a script):**

| Pair | Contrast |
|---|---|
| `fg` on `bg` / `surface` / `surface-muted` | 16.75 / 18.25 / 15.33 : 1 |
| `fg-muted` on `bg` / `surface` / `surface-muted` | 6.58 / 7.16 / 6.02 : 1 |
| `on-accent` on `accent` / `accent-hover` | 5.18 / 7.31 : 1 |
| `accent` (text) on `bg` / `surface` | 4.75 / 5.18 : 1 |
| `danger` on `bg` / `surface` | 6.03 / 6.57 : 1 |
| `success` on `bg` / `surface` | 4.94 / 5.38 : 1 |
| `on-inverse` / `on-inverse-muted` on `inverse` | 16.75 / 8.37 : 1 |
| `border-strong` (control border) on `surface` / `bg` | 3.97 / 3.64 : 1 (≥ 3:1) |

### Fonts

Archivo Variable (OFL, weights 100–900) through the built-in Astro **Fonts API** (`fonts` in `astro.config.mjs`, Fontsource provider, `latin` + `latin-ext` sets for extended Latin characters). Files are downloaded at build time and served from the site's own domain (`dist/_astro/fonts`) — no requests to external servers at runtime. **The first build / dev start requires network access** (the files are cached afterward).

### Components

- `src/components/ui/` — `Button` (primary, secondary, outline, text, plus inverse / outline-inverse for dark backgrounds; sm/md/lg; disabled, loading; `href` → link), `IconButton` (required `label`), `Icon` (a custom SVG set in `icons.ts`), `Input`, `Textarea`, `Select` (native), `Checkbox`, `Radio` (`default` and `card`), `Fieldset`, `Badge` (incl. outline-inverse), `ResponsiveImage` (astro:assets, srcset), `Container`, `Section`, `Skeleton`, `Spinner`, `EmptyState`, `ErrorState`, `Drawer`. Shared variants and classes: `styles.ts`.
- `src/components/layout/` — `Header` (desktop navigation + mobile menu in a Drawer, `actions` slot), `Footer` (a fixed notice about the demo store), `PageHeader`, `Breadcrumb`.
- `src/config/site.ts` — the site name and navigation items (added only once the route exists).
- **Overlay:** the only pattern is `Drawer` on a native `<dialog>` (`showModal()`: focus trap, Esc, `inert` background, focus return). Opening: an element with `data-drawer-open="<id>"`; closing: `data-drawer-close`, Esc or a click on the backdrop.
- **Forms:** every field requires an `id` and a `label`; `hint` and `error` are linked through `aria-describedby`, an error sets `aria-invalid`.

### Motion

All motion is CSS-first (`src/styles/global.css`) and runs only without `prefers-reduced-motion: reduce`.

- **Page transitions** use native cross-document View Transitions (`@view-transition { navigation: auto }`): a short page fade with the header staying in place. `<ClientRouter />` is deliberately not used: every navigation is a full page load, and the component scripts (cart, checkout, 3D, WebMCP) rely on that. Browsers without support navigate as usual.
- **Card → gallery**: `PageTransitions.astro` gives the shared name `product-media` to the clicked card and to the product gallery, only for the duration of a navigation (a product can be listed several times on a page, and names must be unique). Back navigation reverses it when the card is visible. `transitionTargetId` in `BaseLayout` delays the first frame until the target element is parsed.
- **`.reveal`**: scroll-driven entrance; cards in a row follow each other. **`.enter-stagger`**: direct children enter in sequence on page load (hero, product information).
- **Homepage scroll**: `.parallax` (campaign and editorial images), `.hero-drift` / `.hero-fade` (hero leaving the screen), `.rise` (section headings), `.frame-expand` (campaign banner). The footer wordmark (`.rise-letter`) moves on every page. Scroll-driven CSS without JS; browsers without `animation-timeline: view()` show static content. Write `animation-timeline: var(--timeline-view)`, not `view()`: the minifier breaks the literal value in the build. Cropping ancestors must use `overflow-clip`: `overflow-hidden` creates a scroll container and stops the animation.
- **Feedback**: buttons shrink slightly when pressed; the bag counter pulses when the item count grows.

## High-level architecture

```text
                         Astro Storefront
              pages / layouts / UI / server endpoints
                                  |
                                  v
                       Store Services / Contracts
             products / categories / cart / checkout
                                  |
                                  v
                         Store Adapter Factory
                           /             \
                          /               \
                         v                 v
                 Mock Adapter        Medusa Adapter
                 local JSON          Medusa Store API
                 mock services       Medusa.js v2
                         \                 /
                          \               /
                           v             v
                         Normalized Domain Types
```

### Core principle

Pages and components do not know which backend they use. They call shared services, e.g. `getProducts()` or `addLineItem()`. The adapter factory selects the implementation based on the environment configuration.

The Medusa adapter maps Store API responses to the application's domain models. The mock adapter returns data in the same format. Thanks to this, connecting Medusa should not require rewriting the UI.

### Suggested directory structure

```text
.
├── README.md
├── .env.example
├── public/
│   ├── images/
│   └── models/
├── tests/        # Vitest tests (outside src/pages so they do not create routes)
├── e2e/          # Playwright E2E tests: mock/, medusa-down/, responsive/
└── src/
    ├── components/
    │   ├── ui/
    │   ├── layout/
    │   ├── product/
    │   ├── cart/
    │   ├── checkout/
    │   └── three/
    ├── data/
    │   └── mock/
    ├── layouts/
    ├── lib/
    │   ├── store/
    │   │   ├── adapters/
    │   │   │   ├── mock/
    │   │   │   └── medusa/
    │   │   ├── services/
    │   │   ├── config.ts
    │   │   └── types.ts
    │   ├── three/
    │   └── utils/
    ├── pages/
    ├── styles/
    └── types/
```

The structure is a starting point, not a mandate to create all directories at once. Add files as subsequent stages are implemented.

## Demo data

Mocks of the **FORME** brand (fictional) live centrally in `src/data/mock/` — a description of the files and notes on Medusa compatibility: [`src/README.md`](../src/README.md).

```text
src/data/mock/
├── products.json      # 13 products in the Medusa Store API shape (12 shoes: Color × Size; Care Kit: one default variant)
├── categories.json    # 5 categories (including Accessories)
├── collections.json   # 4 collections; the product list in metadata.product_ids
├── promotions.json    # merchandising: announcement + campaigns (not a Medusa resource)
├── homepage.json      # merchandising: hero and homepage section order (not a Medusa resource)
├── reviews.json       # reviews (Medusa has no native reviews module)
├── regions.json       # demo region (PLN, 5 countries) with payment providers — Store API shape
└── shipping-options.json # 4 shipping options with service zones (countries); one unavailable (insufficient_inventory)

src/data/models/manifest.json        # assignment of GLB models and images to FORME products (parts, color presets, poster)
src/assets/images/products/<handle>/ # color images (<color>.png) + thumbnail/poster (thumbnail.png, 512 px)
private/models/sneakers/<handle>.glb # 3D models (outside public/; only through the signed /api/models/… URL)
```

**Product assets.** 12 shoes have local images (one per color) and a GLB model in `metadata.model_3d`. The source was asset packs from an earlier "Kix" product catalog (not stored in the repository; `sourcePack` in the manifest points to the pack). Images, models, color names and descriptions were taken from the packs, while the FORME product identity (id, handle, title, price, EU sizes, stock levels, categories) was left unchanged. The assignment of packs to products is described in `src/data/models/manifest.json`. Images in the data have a `/images/...` address, i.e. a path relative to `src/assets`. `src/lib/images.ts` turns it into an imported asset, because `astro:assets` optimizes (webp, `srcset`) only imported images, while files from `public/` pass through unchanged. Remote URLs (eventually from Medusa) pass through unchanged, and their dimensions are read from `image.metadata.width/height` (optional). The source PNGs were uncompressed, so they were re-saved losslessly (approx. 70 MB → 31 MB).

`regions.json` and `shipping-options.json` are used by Checkout. The mock cart does not need a region: the currency comes from variant prices (all in PLN); checkout verifies that the currency of the cart and shipping options is the region currency.

**Money.** Mocks (like Medusa v2) give amounts in major units (`429` = 429.00 PLN). The adapter converts them at the boundary to integers in the smallest unit (`42900`) with a currency code (`src/lib/store/money.ts`). The base is `calculated_amount` (with VAT); net amounts are not used.

**Known limitations of mock data:**

- The `care-kit` product (stage 06) deliberately covers product page edge cases: no options (one default variant), a single image, no `model_3d` key (a standard page without 3D). Its image and the hero and campaign images still come from Unsplash (some show logos of other brands); they must be replaced before public use.
- The models in the packs have `tripo_part_*` meshes (AI-generated). **The license and provenance of the assets require confirmation** before public use. Model verification (hierarchy, scale, materials) belongs to stage 07.
- Color names come from the packs, e.g. "Grape / Teal". The whole catalog has 24 unique colors, each in one product, so the color filter in `/explore` has a long list of single-product entries. Grouping into color families (e.g. through `metadata`) is a possible extension.
- Shoe image alt text comes from `image.metadata.alt` ("Urban Runner in Grape / Teal"). When it is missing, the mapper generates it from the product name ("…, view 1 of 3").
- Collection membership comes from `collection.metadata.product_ids` (a curated list with an order). The `product.collection_id` field is inconsistent with it (e.g. Best Sellers has 0 products through `collection_id`). In Medusa a product belongs to one collection, so the Medusa adapter uses the same `metadata.product_ids` convention (collections may overlap), and without it — `product.collection_id`.
- The `FIRSTSTEP10` code is presentational content only — no discount is applied.
- Data fix in stage 03: promotion id `promo_winter-edit` → `promo_winter_edit` (the reference from `homepage.json` could not be resolved). The test `tests/store/mock-data-integrity.test.ts` guards the consistency of all relations.

## Data layer (Store Data Layer)

```text
src/lib/store/
├── types.ts            # domain contracts (Product, Money, Promotion, HomepageContent, Review…)
├── errors.ts           # StoreError + error codes + safe messages for the UI
├── config.ts           # resolveStoreConfig() — the single mode selection rule (pure function)
├── env.ts              # reads BACKEND_URL / PUBLISHABLE_KEY from astro:env/server
├── contracts.ts        # CatalogSource, CartSource, MerchandisingSource, ReviewsSource
├── factory.ts          # selects the source implementations for the mode
├── money.ts            # conversion to the smallest unit, ranges, formatting
├── validation.ts       # typed reads of external data (dependency-free)
├── product.ts          # presentation helpers (colors, sold-out state, URLs)
├── cart/               # quantity rules, mock state format, design in metadata, design validation
├── adapters/
│   ├── shared/store-api.ts   # Store API → domain mapper (shared by mock and Medusa)
│   ├── shared/store-api-cart.ts # Store API cart → domain mapper
│   ├── mock/                 # catalog, cart, merchandising, reviews from src/data/mock
│   ├── medusa/catalog.ts     # catalog through Store API v2 (stage 15)
│   ├── medusa/cart.ts        # cart through Store API v2 (fetch, client.ts)
│   ├── medusa/checkout.ts    # checkout through Store API v2 + order placement (stage 18)
│   └── medusa/merchandising.ts # editorial content from homepage.json, references to Medusa by handle
└── services/           # API for pages: catalog, cart, merchandising, reviews, homepage
```

**Rules:**

- Pages and components import only `services/`, types and pure helpers — never JSON files, adapters or the factory.
- External data is validated at the adapter boundary; a contract violation → `StoreError("invalid_data")` with a field path.
- A missing value in domain types is always `null` (never `undefined`).
- The mock adapter returns copies of the data (`structuredClone`) — imported JSON files are not modified.
- `getHomepage()` loads each page fragment independently and returns a `LoadResult` (`ok` / `error`). A section error renders as that section's `ErrorState` (with a server-side log), the other sections keep working. **An error is never turned into an empty list.** An empty collection → the section is skipped (no substitute products).
- Promotions are filtered by status and date window (`starts_at` / `ends_at`).

**`medusa` mode:** the catalog, cart and checkout run on the Medusa Store API (stages 15–16) — details in the section "Medusa mode — trade-offs".

## Homepage

The `/` page (`src/pages/index.astro`) consists of sections in `src/components/home/`: the announcement bar (the `sitewide_announcement` promotion), a hero with art direction (a separate mobile image), categories, sections from `homepage.json` in a defined order (New arrivals → Winter Edit campaign → Best sellers → personalization teaser), `homepage_secondary` campaigns (Last sizes) and reviews. Since stage 16 a section with a nonexistent collection and a campaign without existing products are skipped, and when no collection section resolves, a "Latest" section (newest products) appears. A category tile shows the category's `metadata.image`, and without it the thumbnail of the first product. Product cards: `src/components/product/ProductCard.astro`.

**Decisions of stage 03/04:**

- **Storefront language: English** (`lang="en"`, prices `PLN 429.00`) — all mock content is in English. Documentation, comments and the internal style guide are in English as well.
- **Links to future routes.** Since stage 05 `/explore` (with parameters) and `/collections/*` work. Product cards link to `/products/{handle}` (works since stage 06).
- **Images** are optimized at build time by `astro:assets` (`image.domains: ["images.unsplash.com"]`) and served from the site's own domain (webp, `srcset`). **The build requires network access** (fetching images and fonts).
- No newsletter — there is no backend to store it; we do not show fake interactions. The cart icon in the header works since stage 10. The personalization section leads to customizable products (`/explore?customizable=true`); until stage 11 it had a "coming soon" label, removed in stage 12 because the customizer works.
- Since stage 05 the homepage is rendered on demand (mode from env at runtime). Data is fetched server-side before the HTML is sent, so there is no "loading" state; a data error returns an appropriate HTTP status (e.g. 503) and ErrorState.

## Catalog (Explore and collections)

| Route | Description |
|---|---|
| `/explore` | the whole catalog with search, filters, sorting and pagination |
| `/collections/[handle]` | the same view scoped to a collection (curated order under "Recommended"); unknown handle → 404 |

Both views are rendered on demand through the Store Data Layer (`loadCatalogPage()` in `src/lib/catalog/catalog-page.ts`, `searchCatalog()` in the catalog services). The filtering, facet and sorting logic is pure functions in `src/lib/store/catalog-query.ts` (mock adapter).

### URL parameters

Parser/serializer: `src/lib/catalog/url-state.ts`. All parameters are optional; default values do not end up in the URL.

| Parameter | Values | Example |
|---|---|---|
| `q` | text (trimmed, max 100 characters) | `q=trail` |
| `category` | category handle, comma-separated | `category=lifestyle,retro` |
| `color` | color values from variants, comma-separated | `color=Black,White` |
| `size` | EU sizes, comma-separated | `size=41,42` |
| `availability` | `in-stock` | `availability=in-stock` |
| `customizable` | `true` | `customizable=true` |
| `sort` | `recommended` (default), `price-asc`, `price-desc`, `name-asc` | `sort=price-asc` |
| `page` | number ≥ 1 | `page=2` |

- Unknown parameters and invalid values are discarded, and the server **redirects (302) to the canonical form** (fixed order, canonical values, e.g. `color=white&color=BLACK` → `color=Black,White`). A page out of range → the last page.
- Changing a filter, search or sorting returns to page 1; "Clear all" keeps the sorting.
- Pagination: numbered pages of 9 products (plain links — work without JS).

### Filter semantics

- OR within a facet (e.g. two categories), AND between facets.
- Color, size and availability work **on a single variant**: a product matches when a variant exists that satisfies all selected conditions at the same time (e.g. Black + 40 + In stock only rejects Urban Runner, because the Black / EU 40 variant is sold out).
- Facet counts show the number of products after selecting a given value (with the other filters applied); values with a count of 0 are disabled.
- Price sorting uses the product's minimum price (integer, within one currency); products without a price go last; ties are resolved by catalog order.
- Search: title, subtitle, description, category names and colors; case- and diacritics-insensitive (except "ł", which has no NFD decomposition).

**Mock data limitations:** every product has all sizes 40–45, so the size filter alone does not narrow the results (it works in combination with color and availability). All shoes have a 3D model and `metadata.customizer` (i.e. they are customizable), so the `customizable` filter is not shown in the panel (it is supported from the URL and as an active filter — a link from the homepage). No product creation dates → no "Newest" sorting.

### Interaction

Progressive enhancement (`src/components/catalog/catalog.ts`): without JS the filters are plain GET forms, and pagination and "remove filter" are links. With JS a control change fetches the HTML of the same page for the new URL and replaces only the results region (no reload, focus stays on the control), updates the counts in both filter instances (desktop panel and mobile Drawer), saves the address in history (`pushState`) and handles back/forward (`popstate`). The result count is announced through an `aria-live` region. A fetch error → a message with "Try again" (full navigation). The server remains the only source of filter logic.

### Medusa mode — trade-offs

The Medusa catalog adapter (`src/lib/store/adapters/medusa/catalog.ts`, stage 15) uses `GET /store/regions`, `/store/products`, `/store/product-categories` and `/store/collections` with the publishable key — server-side only. Response mapping goes through the same functions as in mock mode (`shared/store-api.ts`), and catalog operations (`ids` order, collections, category filter, pagination) go through the shared `shared/catalog-data.ts`, so both modes have the same semantics (the test `tests/store/medusa-catalog.test.ts` compares both adapters on the same data).

- **Local search.** Variant option filters (color, size), availability, facets and price sorting have no equivalent in the Store API. The adapter fetches the whole published catalog (pages of 100, limit of 1000 products) and runs the query with the same `runCatalogQuery` as mock. This is enough for a demo catalog; a large catalog needs a search engine (e.g. Meilisearch).
- **10 s cache.** One catalog fetch serves all queries of a page (e.g. category tiles). Errors are not remembered. The product page fetches the product in a separate request (fresh prices and stock levels); the cart and checkout always query the backend.
- **"recommended" order.** Newest products first (`created_at`), ties resolved by `handle` — Medusa has no catalog order field.
- **Region.** Catalog prices and the cart use the same region: the first from `/store/regions` (`adapters/medusa/region.ts`, the cart is created from `region_id`). The Store API does not expose a default store region; a multi-region store requires the customer to choose a region — out of scope.
- **Homepage.** The Medusa Store API does not expose content or promotions, so the hero, sections and banners come from `homepage.json` / `promotions.json` as editorial content (the role of a static CMS). Their references to collections and products are translated by `handle` into data from Medusa (`adapters/medusa/merchandising.ts`); the demo catalog is not used. A section with a collection that does not exist in Medusa and a campaign without any existing product are skipped (with a log entry), and when no collection section resolves — the page shows the "Latest" section (stage 16). A backend error still produces an explicit section error.
- **Reviews.** Medusa has no reviews module, so in `medusa` mode the store has no reviews and the section is not rendered — demo reviews are not shown alongside a real catalog.
- **Images.** Images from Medusa (File Module, e.g. `http://localhost:9000/static/…`) are optimized by astro:assets (webp, `srcset`, `/_image`): `astro.config.mjs` adds the host from `BACKEND_URL` to `image.remotePatterns`. The pattern is created at startup / build, so changing `BACKEND_URL` in production requires a rebuild — without a match the image is shown without optimization. A product without images shows a placeholder; `metadata.model_3d` and `metadata.customizer` enable the 3D view and customizer the same way as in the mocks.

## Product page

The `/products/[handle]` route (rendered on demand). The loader `src/lib/product/product-page.ts` is Astro-independent and tested in both modes.

| Situation | Result |
|---|---|
| Product exists | 200; `?variant=<id>` restores the variant selection (a shareable link, also for a sold-out variant) |
| Unknown `?variant=` | 302 to `/products/{handle}` |
| Form without JS (`?option.<optionId>=…`) | complete selection → 302 to `?variant=`; incomplete → render with a partial selection |
| Unknown handle | 404 (`noindex`) |
| Data source error | an error state with the status from `httpStatusForStoreError` (in `medusa` mode currently 503), no mock data |

- **Variants** (`src/lib/store/variant-selection.ts`): pure logic shared by the server and the browser. Option dependencies are hierarchical in the order of `product.options` — size availability follows from the selected color, and a later choice never blocks an earlier one. Sold-out / non-offered values are disabled and described in text. A product with one variant (including a Medusa default variant) does not show a selector.
- **Price** is formatted only by `formatMoney` on the server; the browser receives ready-made texts in the embedded JSON and calculates nothing.
- **Gallery**: a `scroll-snap` image strip + anchor thumbnails (works without JS); a script adds buttons, a counter, keyboard support (arrows, Home/End) and `prefers-reduced-motion`. An image that cannot be prepared (`getImage` in try/catch) or loaded in the browser is replaced by a placeholder.
- **Cart** (stage 10): "Add to bag" is active for a complete, available variant (with a custom design — "Customized" + size) (requires JS; the server renders the button disabled). A changed design from the customizer is attached to the line item — details in the "Cart" section.
- **"Customize in 3D" CTA** only for a product with a customizer (`model_3d` from the manifest and a valid `metadata.customizer`, section "Customizer"). The button is revealed by a script (hidden without JS); it opens the 3D tab with the customizer. Care Kit has no model.
- **3D view** (stage 08): a Photos | 3D switch above the gallery, only when the model has a configuration in the manifest — details in the "3D models" section.
- **Recommendations**: up to 4 products from the first category (the equivalent of `category_id` in the Store API); an error in this section does not block the page.
- **SEO**: title, description, canonical without variant parameters, Open Graph `product:*`, JSON-LD Product/Offer and BreadcrumbList — "SEO" section.

## SEO

Meta tags are generated by `BaseLayout.astro` from page props; the logic is in `src/lib/seo/` (pure modules tested in `tests/seo.test.ts`, except `social-image.ts` and `catalog-page.ts`, which use `astro:assets`).

**Content source.** Titles, descriptions, images, prices and availability come from store data (the Medusa Store API or mocks in the same shape). Medusa has no native SEO fields, so editors can override them in the admin dashboard through the `metadata` of a product, category or collection:

| `metadata` key | Use | When missing |
|---|---|---|
| `seo_title` | `<title>` / `og:title` (with the suffix ` — FORME`) | product / category / collection name |
| `seo_description` | meta description / `og:description` (≤160 characters) | description → subtitle (product) → generated text |

An invalid value (non-string) is skipped with a warning in the log — it does not break the page.

| Page | Tags |
|---|---|
| Homepage | title `FORME — tagline`, description from the hero, `og:image` from the hero, JSON-LD Organization + WebSite (SearchAction → `/explore?q=`) |
| Product | canonical `/products/{handle}` (without `?variant=`), `og:type=product`, `product:price:*`, `product:availability`, `product:brand`, JSON-LD Product with an offer for each variant (price, currency, availability, SKU, variant URL) and BreadcrumbList |
| Category (`/explore?category={handle}`) | H1 heading, description and tags from category data, `og:image` from the category image (`metadata.image`) or the first product, JSON-LD CollectionPage + ItemList + BreadcrumbList |
| Collection, Explore | like a category; the page number in the title from page 2, `rel=prev/next` |
| Cart, Checkout, 404, errors | title, description, `noindex, nofollow` |

Every page has `robots`, `og:site_name`, `og:locale`, `og:title`, `og:description`, Twitter cards, `theme-color` and a favicon. Social images go through `astro:assets` (JPEG, max 1200 px wide) with `og:image:width/height/alt`. JSON-LD is serialized with `<`, `>` and `&` escaped (content from the backend cannot close the `<script>`).

**Catalog indexing** (`src/lib/seo/catalog.ts`): only Explore, category pages and collections without filters are indexed, along with subsequent pagination pages (own canonical). Sorting alone → canonical to the version without sorting. Search, color, size, availability, "customizable", multiple categories or a category within a collection → `noindex, follow` without a canonical.

**`/sitemap.xml`** (on demand, from the active mode's data): the homepage, Explore, categories with at least one product, collections, products. A data source error → 503 (never an empty map). **`/robots.txt`**: blocks only `/api/`, points to the sitemap. The cart and checkout are not blocked in robots.txt — the crawler must see their `noindex`.

**Absolute URLs** are created only from `site` (`SITE_URL`, `src/lib/seo/core.ts`). Without it canonical, `og:url`, `og:image` and JSON-LD are omitted — the request origin is not trustworthy (Astro ignores the untrusted Host header and substitutes `localhost`; a fix from stage 12).

## 3D models

The preferred model format is GLB / glTF. A model intended for customization should expose separate meshes for the elements whose color can be changed, e.g.:

```text
Sneaker
├── Upper
├── Sole
├── Midsole
├── Laces
├── Tongue
├── Logo
└── Accents
```

Actual mesh names differ between models, so the mesh → zone mapping for local models is stored per model in `src/data/models/manifest.json`. The contract and validation are described in `src/lib/three/model-types.ts`, and a product's model configuration is provided by `resolveModelConfig(product)` (`src/lib/three/model-config.ts`): the manifest for local keys, automatic configuration for remote URLs (stage 16). A product points to a model through `metadata.model_3d`. Not every product has to have a 3D model; in that case we present a standard photo gallery.

### Access to model files (stage 13)

GLB files live in `private/models/sneakers/`, outside `public/`, so they have no permanent public address (`/models/sneakers/<handle>.glb` returns 404). When rendering the page, `ModelViewer.astro` puts a signed URL `/api/models/<file>.glb?e=<expires>&s=<HMAC-SHA256>` into `data-model-src`. The link is valid for 1–2 h and stays the same within a full hour, so the browser cache works. The endpoint (`src/pages/api/models/[file].ts`, logic in `src/lib/three/model-access.ts`):

- serves only files from the manifest, and the file name from the URL never becomes a path;
- rejects (403) a missing signature, a wrong signature, a signature for another file, an expired link and cross-site requests (`Sec-Fetch-Site: cross-site`);
- returns `Cache-Control: private` (at most until the link expires), `ETag` / `304`, `Cross-Origin-Resource-Policy: same-origin`, `X-Robots-Tag: noindex`;
- (stage 14) selects a variant by `Accept-Encoding`: `br` > `gzip` > raw file (with `q=0` handling). The `<file>.glb.br` (brotli q11) and `<file>.glb.gz` (gzip -9) variants are prepared at build time by `scripts/compress-models.mjs`, because the Node adapter does not compress responses, and brotli q11 is too slow per request. The response has `Content-Encoding`, `Vary: Accept-Encoding`, the variant's `Content-Length` and an `ETag` with a suffix (`"…-br"`, `"…-gz"`). A missing variant or a variant older than the GLB (e.g. `astro dev` before the first build, a model replaced without `npm run models:compress`) means the raw file. Transfer drops by 16% on average (brotli), e.g. `urban-runner` 2.04 → 1.71 MB.

The `src` value in the manifest and `metadata.model_3d` (`/models/sneakers/<handle>.glb`) has not changed. It is now a model identifier rather than a file address: it goes into the `designId` of designs and into product data in Medusa. An expired link (e.g. a tab open for several hours) gives the viewer a "Reload the page…" message and a button to return to the photos.

**Limitation.** The model is rendered by Three.js in the browser, so the whole file reaches the client anyway and can be saved with developer tools. The mechanism protects against hotlinking, bulk downloads from permanent URLs and indexing, but is not intellectual property protection. Only server-side rendering would provide such protection.

**Deployment.** The server reads files from `private/` relative to the process working directory. Run `node dist/server/entry.mjs` from the project directory and copy the `private/` directory together with `dist/` — including the generated `.glb.br` / `.glb.gz` files (without them the server sends models uncompressed). If a file from the manifest does not exist on disk, the endpoint returns 404 and logs `file_missing`.

### Remote models (stage 16)

`metadata.model_3d` can be a `https://…/model.glb` URL (or `http://` on the host from `BACKEND_URL` — local Medusa, e.g. a file in `static/`). The browser still does not connect to the file host:

- `ModelViewer.astro` inserts a signed link `/api/models/remote/<hash>.glb?u=<url>&e=&s=`. The signature (the same `MODEL_URL_SECRET`) covers the whole URL, and the server fetches **only URLs it signed itself** that pass validation (https / http for the `BACKEND_URL` host, no credentials). A changed `u` → 403 (or 404 when the hash in the path does not match); redirects are checked by the same rule.
- `src/lib/three/remote-model-cache.ts`: 64 MB limit (also without `Content-Length`), 20 s timeout, check of the GLB header and required extensions; an in-memory cache (256 MB) and a disk cache (`<tmpdir>/astro-storefront-remote-models`, 1 GB, oldest files are evicted), conditional revalidation (`ETag` / `Last-Modified`) at most every 10 min — a revalidation error keeps the previous version with a warning. gzip is computed before the first response, brotli in the background; `Accept-Encoding` negotiation as in stage 14.
- **Automatic configuration** (`model-config.ts`, `model-gltf-json.ts`): zones from node names (`Upper`, `Sole`/`Outsole`, `Midsole`, `Laces`/`Lace`, `Tongue`, `Logo`, `Accent(s)` — case-insensitive, the full name or a prefix with a separator, e.g. `Upper_L`, `Sole.001`), version = a number from the SHA-256 hash of the content (replacing the file invalidates designs in carts — intended), poster = the product thumbnail.
- A broken, too large or unavailable file → the page shows the photo gallery, the reason goes to the server log. A model without recognized zones → a 3D preview without the customizer.
- **Multi-instance deployment:** each instance fetches and compresses the model itself (local cache); `MODEL_URL_SECRET` must be shared.

File conventions, versioning, performance budget, the quality checklist with results for the 12 models, viewer requirements (incl. `MeshoptDecoder`), license and known risks: **[`docs/3d-assets.md`](3d-assets.md)**. The automatic model check runs in `npm test` (`tests/three/`).

### 3D viewer (stage 08)

```text
src/lib/three/types.ts        # public contract: ViewerOptions, ViewerHandle, ViewerError
src/lib/three/framing.ts      # pure framing and DPR math (unit tests)
src/lib/three/scene.ts        # renderer, lighting, GLTFLoader + MeshoptDecoder + DRACOLoader, resource disposal
src/lib/three/viewer.ts       # createViewer(container, options): controls, resize, on-demand render, dispose
src/lib/three/webgl.ts        # WebGL detection without importing Three.js
src/components/three/         # ModelViewer.astro (markup, states) + model-viewer.ts (DOM integration)
src/components/product/ProductMedia.astro  # Photos | 3D switch on the product page
```

- **On-demand loading.** Photos are shown by default. Three.js (chunk of approx. 670 kB, 167 kB gzip) and the model are downloaded only after the "3D view" tab is selected (dynamic `import()`). Catalog pages and products without a model do not load 3D code.
- **When there is a 3D view:** when `resolveModelConfig(product)` returns a configuration — a model from the manifest (the pipeline from stage 07) or a valid remote model (stage 16). Without JS the switch is not shown and the plain gallery remains.
- **Draco (stage 16):** `DRACOLoader` with a WASM decoder from the site's own domain (`public/draco/`, a copy of the files from `three/examples/jsm/libs/draco/gltf/`; the test `tests/three/draco-decoder.test.ts` guards consistency after a `three` update). The decoder (~190 KB) is downloaded only for Draco models.
- **Interactions:** rotation by mouse and touch, zoom (wheel / pinch) with limits, no panning, the camera does not go below the ground. A "Reset view" button. From the keyboard: arrows rotate, `+` / `−` zoom in and out. No autorotation; with `prefers-reduced-motion` rotation has no inertia.
- **On-demand rendering:** a frame is produced only after a change (movement, resize, DPR) and during the motion damping time. There is no constant loop. DPR is capped at 2.
- **Fallback:** no WebGL, 404, a corrupted GLB and WebGL context loss give a message and a "Show photos" button. A black canvas does not stay on screen, because the background is provided by the container.
- **Lifecycle:** one renderer per element. `dispose()` is idempotent and releases geometry, materials, textures, environment, controls, listeners, the `ResizeObserver` and the renderer, then removes the canvas. The viewer is disposed when returning to photos and on `pagehide`; returning from bfcache recreates it if it was open.

### Customizer (stage 09)

```text
src/lib/store/customizer.ts         # reading and validating metadata.customizer (an object or JSON in text)
src/lib/three/customizer-spec.ts    # specification: model zones + product colors + colorways (compatibility validation)
src/lib/three/design-schema.ts      # SneakerDesign v1, validation (parseDesign), canonical serialization, designId
src/lib/three/design-state.ts       # pure transitions: zone color, colorway, starting design; draft in localStorage
src/lib/three/material-updater.ts   # zones → meshes (manifest), material clones, tint in the shader
src/lib/product/customizer.ts       # buildCustomizerConfig: product + model → configuration or warnings
src/lib/product/design-payload.ts   # buildDesignLineItemPayload — payload for a cart line item (stage 10)
src/components/three/SneakerCustomizer.astro  # viewer + configuration data (media column)
src/components/three/CustomizerPanel.astro    # panel with controls (purchase column / bottom sheet)
src/components/three/CustomizerControls.astro, sneaker-customizer.ts
```

#### When a product has a 3D view and customizer

| Product data | Product page |
|---|---|
| No `metadata.model_3d` (or `null` / `""`) | Standard: gallery, variants, purchase panel |
| `model_3d` of the wrong type, a key outside the manifest, or an unavailable URL / not a GLB | Standard + a warning in the server log |
| model without zones (a remote URL without names per the convention) | 3D preview without the customizer + a warning |
| model with zones, invalid `metadata.customizer` | 3D preview without the customizer + a warning |
| model with zones, no `metadata.customizer` | Customizer with the **default palette** (stage 16) |
| model with zones and a valid `metadata.customizer` | 3D view with the customizer and the "Customize in 3D" CTA |

Invalid metadata never disables the product page — the product only loses the 3D view or customizer. The `customizable` flag is derived (`model_3d` and no `customizer` error); there is no separate field in metadata. Ultimately the model decides: the CTA and the "customizable" filter may include a product with a remote model without zones — the CTA appears only once the browser confirms the customizer.

**Default palette** (`src/config/customizer-defaults.ts`): shared FORME colors from the mocks (upper: Chalk White, Jet Black, Navy, Cobalt Blue, Crimson, Moss Green; sole: Chalk White, Bone, Gum, Stone Grey, Jet Black; accent and laces analogously; midsole / tongue / logo inherit the sole / upper / accent palette), without colorways. The first color of each zone is **"Original"** — the model's original texture (the texture color from the manifest or a `#FFFFFF` marker appended to the remote model's `textureColors`), so the customizer starts from an untinted model. A custom `metadata.customizer` takes precedence.

#### `metadata.customizer` (Medusa and mock)

The customizer's sales data lives with the product, so colors and colorways are changed in Medusa, without a deploy. The model manifest describes only the asset (file, zones, mesh mapping, texture colors) and changes only with a new GLB.

```json
{
  "model_3d": "/models/sneakers/urban-runner.glb",
  "customizer": {
    "zoneColors": {
      "upper":  [{ "name": "Petal Pink", "hex": "#E9B8C2" }, { "name": "Navy", "hex": "#1E2A4A" }],
      "sole":   [{ "name": "Petal Pink", "hex": "#EEC9D0" }, { "name": "Chalk White", "hex": "#F4F2EE" }],
      "accent": [{ "name": "Petal Pink", "hex": "#E9B8C2" }, { "name": "Sun Yellow", "hex": "#EFC23D" }]
    },
    "presets": {
      "Petal Pink": { "upper": "#E9B8C2", "sole": "#EEC9D0", "accent": "#E9B8C2" }
    }
  }
}
```

- `zoneColors`: the allowed colors of each model zone (required for every zone from the manifest; no duplicates). The customizer shows only these colors.
- `presets`: colorways — the key is the value of the product's Color option, the value is the color of each zone (must be on its zone's list). A Color value without a colorway can be selected, but the customizer has no colorway for it (a warning in the log).
- In the Medusa admin dashboard metadata is key–value pairs: `customizer` can be entered as JSON in text. Through the Admin API (or a seed) store it as an object. Medusa does not merge nested objects — an update must contain the whole `customizer`.
- When the manifest has to be touched: only for a new 3D model (a GLB file, mesh mapping). A new color, new allowed shades, a new product on an existing model — Medusa only.

#### Behavior

- **Where:** the "Customize" button next to the Color option (without a color option — "Customize in 3D" below "Add to bag") opens the 3D view and the customizer panel (`CustomizerPanel.astro`). Desktop: the panel replaces the product information in the sticky column, and the model stays next to it — no scrolling. Mobile: a bottom sheet of ~half the screen, the viewer above it (reduced). The panel is not modal (the model next to it can be rotated); it is closed by "Done", Esc, returning to photos and a viewer error, and focus returns to the button. The "3D view" tab alone shows only the model. One viewer, one WebGL context.
- **Colorway = variant:** selecting a colorway selects that color in the purchase panel (price, availability, SKU as with a manual selection), and selecting a color in the panel sets its colorway — also overwriting custom changes. Changing the size does not touch the design. Custom zone changes mark the colorway as "customized"; Reset returns to the colorway of the selected color. The colorway of a sold-out color is disabled. Without a selected color the model starts from the texture colors.
- **"Customized" selection:** a custom design (deviating from the colorway) replaces the Color option in the purchase panel with a "Customized" choice — just select a size (`src/lib/product/customized-selection.ts`). The design travels in the line item's `metadata`, and the line item points to:
  - the **"Custom" variant** (stage 19), when the product has one: the value `Custom` in the Color option and a variant in every size. Price and stock come from the Custom variant (mock data: model price + 130 PLN, `manage_inventory: false`). The mapper (`adapters/shared/store-api.ts`, `src/lib/store/custom-variant.ts`) separates them into `Product.customVariants` and removes `Custom` from options, so they do not reach color selection, filters, the price range or JSON-LD. `addToCart` accepts a Custom variant only with a design, and a design on a product with Custom variants — only on a Custom variant (otherwise `invalid_input`);
  - the **base variant**, when the product has no Custom variants: the color the design started from; when it is unavailable or unknown — the first available variant in that size, in data order. Size availability is computed across all colors.

  The cart shows "Color: Customized · Size: 42". Medusa does not return split line item options, so there the title "Custom / EU 42" with a design is displayed as "Customized / EU 42" (cart, confirmation, account). In Medusa, Custom variants are added in the admin dashboard or with a `medusa exec` script (stage 19 used `setProductProductOptionsWorkflow` + `createProductVariantsWorkflow`: since Medusa 2.16 the option value has to be attached to the product). Selecting a color in the panel abandons "Customized" and sets the colorway of that color (also the base color); Reset returns to the base color.
- **`SneakerDesign` contract:** `{ version: 1, productId, modelSrc, modelVersion, zones: { upper: "#RRGGBB", … }, presetId }` — pure JSON data, no Three.js objects.
- **Design validation:** rejects unknown fields, zones outside the model, colors outside the product's zone lists, and a design of another product or model version; missing zones are filled in with base colors.
- **`designId`:** `dsn_` + FNV-1a 64-bit of the canonical content (product, model, colors) — the same look always has the same identifier.
- **Price:** appearance does not change it. Neither the design nor the payload contains price fields.
- **Persistence:** a per-product draft in `localStorage` (`forme:design-draft:<productId>`), validated on read; a draft with colors removed from the product is rejected.
- **Color with baked-in textures:** the shader replaces `baseColorTexture` with luminance normalized by the texture's average brightness and multiplies it by the zone color. A zone in a color from `textureColors` (manifest) shows the original texture. Changing the color changes only uniforms.
- **Missing mesh:** the viewer returns `missingMeshes` and `unavailableZones`; the zone section shows a message and disables the swatches. A viewer error disables the controls.
- **DOM events:** `purchase:change` (panel → customizer), `purchase:select-option` (customizer → panel), `customizer:change` (`detail: { productId, custom, color, design }`, also the initial state) — the purchase panel attaches the design to the cart and switches to "Customized" when `custom: true`; `purchase:change` carries `customized` (the customizer then does not reset the design).

## Cart

| Element | Description |
|---|---|
| Header | bag icon with the item count — a link to `/cart` (works without JS), the count is filled in by the browser |
| Product page | "Add to bag" → after the server response, the "Added to your bag" drawer (line item, subtotal, Checkout / View bag) |
| `/cart` | line items (color image, variant, unit price, value, quantity 1…limit, removal), 3D design (color swatches + `designId`), summary, CTA to `/checkout` |
| States | loading (the server does not know localStorage, so it does not render an empty cart), empty, error with "Try again", a line item error next to the control |

**Architecture.** One browser entry point: `POST /api/cart` (actions `retrieve`, `add`, `update`, `remove`, `clear`; validation in `src/lib/cart/request.ts`, handling in `handler.ts`). Services (`services/cart.ts`) validate the quantity (an integer 1–10 per line item), the variant's membership in the product, availability and the design (the same specification as the customizer), and then call the `CartSource` of the active mode. The response contains a view with amounts formatted on the server — the browser calculates nothing, and the UI changes only after the response.

| | Mock | Medusa |
|---|---|---|
| Where the cart lives | `localStorage` (`forme:cart`): versioned state `{ v: 1, lines: [{ variantId, quantity, metadata }] }` — no prices | Medusa; `cart_id` in the `forme_cart` cookie (httpOnly, SameSite=Lax, 30 days) |
| Prices and totals | the adapter from the catalog, on every request | backend (`unit_price`, `item.total`, `cart.item_total`, `cart.total`) |
| Stock level | `inventory_quantity` (line item limit = min(10, stock)); excess → `insufficient_inventory` | verified by the backend; rejection → `cart_rejected` |
| Corrupted / stale state | rejected with a message; line items without a variant disappear, quantities above stock are reduced | an expired / completed cart → empty with a message, a new one on add |

- **3D design on a line item:** `metadata: { design_id, design }` — the same shape in both modes. Medusa v2 accepts `metadata` when adding a line item but does not validate it, so the design is checked before sending and again on read (consistency of `designId` with the content). The same variant with the same design increases the line item quantity, a different design is a separate line item (in Medusa the adapter merges, regardless of backend behavior).
- **No mode mixing:** the cart token is read only from the active mode's storage; in Medusa mode the browser removes the local mock state. A Medusa error is shown as an error — no mock cart.
- **Tab synchronization:** a change of `forme:cart` in another tab refreshes the count and the cart page.
- **Security:** the endpoint requires `Content-Type: application/json` (a cross-origin request requires a CORS preflight), has a body size limit and does not log tokens or request contents. The Medusa adapter logs only the method, path and status.
- **Guard in tests:** cart completion and payment collections / sessions only in the Medusa checkout adapter — `tests/cart/no-order-calls.test.ts` searches `src/`.

**Assumptions to confirm on a running Medusa** (the Store API documentation does not specify them): cart amounts in major currency units; the meaning of `item_total` (line item value with tax, without shipping); the error format for out-of-stock items. Since stage 15 the path to the cart also works in `medusa` mode (verified manually on a local Medusa 2.23).

## Checkout

`/checkout` is a single page with three steps and an order summary on the side:

| Step | Contents |
|---|---|
| 1. Details | email, first name, last name, country (from the region), street, apartment (optional), postal code (format depends on the country), city, phone (optional). After saving — a summary of the data with "Edit" |
| 2. Delivery | shipping options for the address country (name, description, price; unavailable ones are disabled); selecting one immediately refreshes the summary |
| 3. Payment & review | payment method selection (radio; a single provider is selected by default), review of details, delivery and totals; mock: a "Not in demo" badge and a "Checkout ends here" frame; Medusa: a "Place order · total" button |

Page states: loading (the server does not know the cart from localStorage), empty (an empty / lost cart → links to the catalog and cart, not an empty form), error with "Try again" (e.g. Medusa unavailable — no mock data).

**Boundary of operation.** Mock mode: there is no button or path for placing an order and no success message. Medusa mode: an order is placed only by the `place-order` action (section "Order placement"). In both modes the form does not ask for card data or CVV and there are no redirects to an operator. This is guarded by the tests: `tests/cart/no-order-calls.test.ts` (searches `src/`, checks the protocol action list, the location of payment calls and the only confirmation page) and `tests/checkout/checkout-markup.test.ts`.

**Architecture.** One browser entry point: `POST /api/checkout` with the actions `load`, `update-details`, `select-shipping` and (Medusa only) `place-order` (`src/lib/checkout/`). The `services/checkout.ts` service validates customer data with the shared module `src/lib/store/checkout/details.ts` — the same one the browser uses, so field messages are identical — and calls the `CheckoutSource` of the active mode. `prepareCheckout()` assembles the data for the last step before the order (`CheckoutData`); in mock mode the demo ends there. Amounts are formatted by the server.

| | Mock | Medusa |
|---|---|---|
| Customer details and delivery choice | **sessionStorage** (`forme:checkout`): versioned state `{ v: 1, details, shippingOptionId }` — disappears when the tab is closed; the server stores nothing and validates the state on every request | saved in the Medusa cart (`POST /store/carts/{id}` with `email`, `shipping_address`) |
| Shipping options | `shipping-options.json`, filtered by country (`service_zone.geo_zones`) | `GET /store/shipping-options?cart_id=`; `calculated` options priced by `POST /store/shipping-options/{id}/calculate` (a pricing error → the option is unavailable) |
| Delivery selection | state in sessionStorage | `POST /store/carts/{id}/shipping-methods` with `{ option_id }` |
| Total | adapter: line item value + delivery | backend: `item_total`, `shipping_total`, `total` |
| Payment methods | `regions.json` → `payment_providers` (presentation) | `GET /store/payment-providers?region_id=` |

Payment provider identifiers are mapped to UI labels in `src/lib/store/checkout/payment-methods.ts` (e.g. `pp_stripe_stripe` → "Card", unknown → a name derived from the identifier). Changing the country to one the selected delivery does not reach clears the selection (mock — with a message; Medusa does it itself when the address is updated). Form data is not logged: logs contain only the names of invalid fields and error codes.

**Assumptions to confirm on a running Medusa:** amounts in major units; the selected option in `shipping_methods[].shipping_option_id`; the cart field set from the `fields` parameter (region with countries, address, shipping methods, totals). According to the documentation `POST /store/carts/{id}` deletes previously selected payment methods — the storefront creates the payment session only in `place-order`, so this has no effect. No billing address (data minimization).

## Order placement (stage 18)

`medusa` mode only (`CheckoutSource.placesOrders`). In mock mode `place-order` returns 503 `not_configured`, and the UI does not show the button.

**UI flow.** The only available shipping option is selected automatically after the address is saved, without moving focus. The only payment provider is selected by default. With several options the customer chooses. "Place order · total" is active once everything is complete: details, delivery, payment. The payment selection is browser state: the server receives only the provider identifier in the `place-order` action.

**Medusa calls** (`adapters/medusa/checkout.ts`, verified on Medusa v2):

| Step | Endpoint |
|---|---|
| Cart check | `GET /store/carts/{id}`: email, address and shipping method, otherwise `checkout_incomplete` |
| Provider check | `GET /store/payment-providers?region_id=`: a provider outside the region gives `invalid_input`, without creating a payment |
| Payment collection | `POST /store/payment-collections` `{ cart_id }` (idempotent) |
| Session | `POST /store/payment-collections/{id}/payment-sessions` `{ provider_id }` |
| Completion | `POST /store/carts/{id}/complete`: `type: "order"` is success; `type: "cart"` or 4xx gives `order_rejected`, the cart stays |
| Confirmation | `GET /store/orders/{id}` |

**After success** `/api/checkout` deletes the cart cookie and sets the httpOnly `forme_order` cookie (path `/order`, one day), and the browser goes to `/order/confirmed/[id]`. `GET /store/orders/{id}` in Medusa does not require login, so the page shows the order only with a matching cookie. Any other ID gets 404 without querying the backend. A logged-in customer also has a link to the order in the account.

**Security.** No card fields. A Medusa error message from `complete` may contain customer data, so only its type goes to the log. A completed cart is invalid for checkout: a retry gives `cart_empty`, and a second order is not created.

**Tests:** `tests/checkout/place-order.test.ts` (Store API HTTP mock in `tests/cart/fake-medusa.ts`), `tests/cart/no-order-calls.test.ts`, `tests/checkout/checkout-markup.test.ts`, E2E `e2e/mock/edge-cases.spec.ts` and `e2e/medusa-down/medusa-unavailable.spec.ts`.

## Customer account (stage 17)

The `/account` customer area runs on an **unmodified** Medusa v2 (the `emailpass` provider, default configuration). In `mock` mode only the account icon and a login window with a note that accounts require Medusa are visible. The form is then inactive, and the other `/account/*` pages redirect to login.

| Page | Contents |
|---|---|
| `/account/login`, `/account/register` | login and registration (first name, last name, email, password min. 8 characters); on success a redirect to `next` (only a path within the store) |
| `/account` | overview: the 3 latest orders, profile, shortcuts |
| `/account/orders?page=` | order list, 10 per page, newest first |
| `/account/orders/{id}` | line items (with the 3D design from the line item's `metadata`), statuses, address, shipping methods, totals, return state |
| `/account/returns` | orders with return activity (an overview of up to the 100 latest orders) |
| `/account/profile` | first name, last name, phone; email read-only |
| `/account/addresses` | list, add, edit, delete, default address |
| `POST /account/logout` | removes the session and cart cookies |

**Session.**
- The customer JWT from `POST /auth/customer/emailpass` goes into the httpOnly `forme_customer` cookie (`SameSite=Lax`, `Secure` on https, `maxAge` up to the token's `exp`; by default Medusa issues a token for 1 day).
- The storefront has no session store. The token signature is verified by Medusa on every request.
- A 401 from a request with a customer token means an expired session: the storefront clears the cookie and redirects to login with a return to the current page. A 401 without a customer token (e.g. a wrong publishable key) remains a configuration error (`backend_error`).
- The token does not reach HTML, client scripts or logs.
- The header icon shows the "logged in" state based on the mere presence of the cookie, without querying Medusa on every page.

**Forms.**
- Native `POST` to Astro pages, the Post/Redirect/Get pattern, work without JavaScript.
- CSRF protection: Astro's `security.checkOrigin` (enabled by default) rejects forms from a foreign domain (403). Plus `SameSite=Lax`.
- Validation is done by the server (`src/lib/store/customer/validation.ts`). The address uses the Checkout rules (`validateAddress` in `checkout/details.ts`). The password is never returned to the form.
- Invalid login credentials give a single message, with no distinction between "no account" / "wrong password".

**Architecture.**
- The `CustomerSource` contract (`contracts.ts`) has two adapters:
  - `adapters/medusa/customer.ts`,
  - `adapters/mock/customer.ts`: `available: false`, every method throws `not_configured`.
- Pages use `services/customer.ts`.
- Response mappers are in `adapters/shared/store-api-customer.ts`. An unknown order status gives `unknown`, not a page error.
- Shared page rules, i.e. requiring a session, `Cache-Control: private, no-store` and expired session handling, are in `src/lib/account/guard.ts`.

| Operation | Medusa endpoint |
|---|---|
| Registration | `POST /auth/customer/emailpass/register` → `POST /store/customers` (registration token) → `POST /auth/customer/emailpass` |
| Login | `POST /auth/customer/emailpass` |
| Profile | `GET` / `POST /store/customers/me` |
| Addresses | `GET` / `POST /store/customers/me/addresses`, `POST` / `DELETE /store/customers/me/addresses/{id}`; countries from `GET /store/regions` |
| Orders | `GET /store/orders` (Medusa filters by the customer from the token), `GET /store/orders/{id}` |
| Cart assignment | `POST /store/carts/{id}/customer` |

**Order ownership.** `GET /store/orders/{id}` in Medusa **does not require login**: a UUID-format ID acts as a password. The adapter fetches the order with `customer_id` and compares it with `GET /store/customers/me`. Someone else's order, a guest order or a nonexistent one gives 404, without confirming that it exists.

**Returns — view only.** The Store API has no endpoint for listing returns (there is only an endpoint that creates and immediately confirms a return), and the `returns` relation is outside the list of allowed order fields (Medusa 2.23 removes it from the query without an error). The return state is therefore derived from:
- `items.detail`: `return_requested_quantity`, `return_received_quantity`, `return_dismissed_quantity` and `written_off_quantity`,
- `payment_status`: `refunded` / `partially_refunded`.

The logic is in `src/lib/store/customer/returns.ts`. Returns are created by staff in the Medusa admin dashboard.

**Logged-in customer checkout.**
- Login and registration assign the current cart to the account. A new cart of a logged-in customer is assigned in `/api/cart`.
- An assignment error does not block login or the cart; it goes only to the log.
- `checkout.astro` attaches account data (`src/lib/checkout/prefill.ts`) as JSON in the page: email, first and last name, phone, the default address and a list of addresses to choose from.
- The form is filled in only when the cart has no data yet. Nothing is sent automatically.
- An error fetching account data does not block checkout.

**Deliberately out of scope:**
- password reset (default Medusa only emits the `auth.password_reset` event and does not send an email),
- changing email and password,
- return requests,
- guest order transfer,
- MFA and email verification (when Medusa requires them, login ends with a message about an unavailable integration),
- token refresh,
- login rate limiting (to be provided at the infrastructure level).

**Deployment note (`checkOrigin`).**
- Without `security.allowedDomains` Astro does not trust the `Host` header and compares `Origin` with `localhost`.
- Browsers send `Sec-Fetch-Site: same-origin`, so forms work. A browser without this header (very old versions) would get 403.
- If this is a problem, set `security.allowedDomains` to the store domain.

## WebMCP (tools for browser agents)

The store registers tools through the browser's WebMCP API (`document.modelContext`), so an agent working in the customer's tab can search, fill the bag and prepare the checkout without guessing the page structure. The tools use the same clients, endpoints and validation as the page, and the customer sees every change. Browsers without WebMCP only run a feature check.

| Tool | Where | What it does |
|---|---|---|
| `search_products`, `get_product` | every page | catalog with filters; variants with ids, price and availability |
| `open_page` | every page | opens one of the known store pages, never an arbitrary address |
| `get_cart`, `add_to_cart`, `update_cart_item` | every page | the bag; quantity 0 removes an item |
| `get_orders` | every page, signed-in customer | order list or one order, read-only |
| `customize_sneaker`, `add_custom_design_to_cart` | product with the customizer | colors of the shoe parts; the design goes to the bag by `design_id` |
| `get_checkout`, `set_delivery_details`, `select_shipping_option` | `/checkout` | state and steps of the checkout |
| `select_payment_method`, `request_order_confirmation` | `/checkout`, Medusa mode only | payment method; asking the customer to place the order |
| `place_order` | `/checkout`, Medusa mode with `WEBMCP_PLACE_ORDER=true` | places the order; replaces `request_order_confirmation` |

**Placing an order.** By default no tool places an order. `request_order_confirmation` opens a dialog (`OrderConfirmDialog.astro`) and waits. After the customer's click the page loads the checkout again: if the items, address, delivery, payment or total changed, it shows the new data and asks again. While the dialog is open, other tools that change something return `awaiting_user`. The dialog cannot recognise an agent that controls the customer's mouse — that is up to the browser or the agent.

**Orders placed by the agent.** `WEBMCP_PLACE_ORDER=true` (read at runtime, `src/lib/webmcp/agent-orders.ts`) replaces the dialog with `place_order`. Only the exact value `true` turns it on. The same checks apply: a complete checkout, the total given by the agent, and fresh data before the order — a change returns `checkout_changed` and nothing is ordered. The tool has `consequentialHint`, so the browser may ask the customer, but the store does not know whether it did. The setting decides which tool is offered; it is not an access control on `/api/checkout`.

**Privacy.** `get_checkout` returns which contact fields are filled in, not their values. `get_orders` omits the email, address and phone. Tool input is not logged. Tools are not exposed to other origins.

**Code.** `src/lib/webmcp/support.ts` and `register.ts` are the only modules that know the browser API — the W3C draft and the shipped API still differ. Definitions are in `src/lib/webmcp/tools/` (dependencies passed as arguments), the browser wiring in `src/components/webmcp/`. Read endpoints: `GET /api/catalog`, `/api/products/[handle]`, `/api/account/orders` (logic in `src/lib/webmcp/server/`). A tool returns errors as `{ ok: false, error }`, because the browser replaces exceptions with a general message.

**Enabling.** The page must run on HTTPS or localhost.

- Locally: Chrome with `chrome://flags/#enable-webmcp-testing`; DevTools → Application → WebMCP lists the tools and runs them.
- Production: WebMCP is an origin trial. Register the domain with [Chrome](https://developer.chrome.com/docs/ai/webmcp) and Edge, and put the tokens, comma-separated, in `WEBMCP_ORIGIN_TRIAL_TOKENS`. Tokens expire and need renewing. Prerendered pages (404, style guide) use the value from the build.

**Tests:** `tests/webmcp/`, `tests/cart/no-order-calls.test.ts` (no tool has its own path to order placement), E2E `e2e/mock/webmcp.spec.ts`, `e2e/medusa-down/webmcp.spec.ts` and `e2e/agent-orders/webmcp.spec.ts` on the browser's own API.

## Proposed implementation order

1. Project foundation — Astro, TypeScript, Tailwind, tooling configuration.
2. Design system — tokens, base components, layout.
3. Store data layer — types, mocks, adapters and mode selection.
4. Homepage.
5. Product listing / Explore.
6. Product details.
7. 3D assets pipeline.
8. 3D viewer.
9. Sneaker customizer.
10. Cart.
11. Checkout.
12. Quality assurance — tests of both modes, responsiveness, performance and documentation.

## Project completion criteria

State after stage 12 (details and evidence: [`docs/qa-report.md`](qa-report.md)).

- [x] The application runs without Medusa.
- [x] Mock mode runs on local JSON data.
- [x] Setting both environment variables switches the application to Medusa.
- [x] A Medusa failure does not cause a silent switch to mocks.
- [x] Products, categories, variants and prices are mapped correctly — a shared Store API mapper in both modes (Medusa catalog since stage 15).
- [x] Search, filtering and sorting work (mock mode).
- [x] Product pages work (mock mode).
- [x] The 3D viewer and photo fallback work.
- [x] The color customizer works.
- [x] The 3D configuration reaches the cart line item.
- [x] The cart keeps its state after a refresh.
- [x] Delivery selection and Checkout forms work.
- [x] Mock mode does not place orders; Medusa mode places them only through the payment provider from the region, without card data (stage 18).
- [x] Key paths are covered by tests (Vitest + Playwright).

## Useful documentation

- [Astro — environment variables](https://docs.astro.build/en/guides/environment-variables/)
- [Medusa — storefront development](https://docs.medusajs.com/resources/storefront-development)
- [Medusa — JavaScript SDK](https://docs.medusajs.com/resources/js-sdk)
- [Medusa — publishable API keys](https://docs.medusajs.com/resources/storefront-development/publishable-api-keys)
- [Three.js documentation](https://threejs.org/docs/)
- [Tailwind CSS documentation](https://tailwindcss.com/docs)
