# FORME — sneaker store with a 3D customizer

A storefront for **Medusa.js v2** built with **Astro**, featuring a sneaker viewer and customizer powered by **Three.js**. Shoppers rotate the shoe model, change the colors of the upper, sole and accents, and their design goes into the cart together with the selected variant.

The store works out of the box after cloning, using built-in demo data. Set two environment variables and it switches to your Medusa backend, with no code changes and no backend modifications.

![3D customizer: shoe model and zone color panel](docs/screenshots/customizer.png)

> **This is a demo of the purchase flow.** Without Medusa, the store takes the shopper from the catalog to the last Checkout step and does not place orders. With Medusa connected, Checkout ends with an order placed through the payment provider configured in the region (manual payment by default). The storefront never asks for card details.

## Features

- **3D customizer in the browser.** Rotate, zoom, color individual shoe zones, pick ready-made colorways and reset. Every design gets a stable identifier (`designId`), is stored on the cart line item and survives a page refresh. A custom design costs the same as the base variant, unless the product has ["Custom" variants](#3-add-metadata-optional) with their own price.
- **3D models straight from the Medusa admin.** Paste a `.glb` file URL into the product metadata. The store recognizes the shoe parts by mesh names and enables the customizer with a default palette. Draco and meshopt models are supported.
- **Works without a backend.** If the Medusa variables are missing, the store uses local data: 13 products, categories, collections and shipping options. When Medusa is configured but not responding, the store shows an error and **never swaps in demo data**.
- **Full catalog.** Search, filters (category, color, size, availability), sorting and pagination, all stored in the URL. Filters also work without JavaScript.
- **Customer account.** With Medusa connected, customers register and sign in. They can view their orders and returns, edit their profile and address book, and Checkout is prefilled from the account. It works on an unmodified Medusa. In demo mode only a sign-in dialog is shown, explaining that accounts require Medusa.
- **Cart and Checkout on the Store API.** Prices, totals, stock levels, shipping options and payment methods come from Medusa. The storefront recalculates nothing on its own.
- **Order placement.** The customer picks shipping and a payment method (a single option is selected automatically), and "Place order" creates the order in Medusa and shows a confirmation page.
- **Ready for browser agents (WebMCP).** In browsers with WebMCP, an agent can search the catalog, design a shoe, fill the bag and prepare the checkout using the store's own tools. By default the customer places the order, in a confirmation dialog. [How to use it](#browser-agents-webmcp).
- **SEO from store data.** Titles, descriptions, canonical URLs, Open Graph, schema.org structured data (Product, Offer, Breadcrumb), `sitemap.xml` and `robots.txt`. Editors can override the title and description in Medusa metadata.
- **Smooth page transitions.** The product image grows from the card into the product gallery and back, using native View Transitions with no animation library. Motion is subtle and turned off under `prefers-reduced-motion`.
- **Fast and accessible.** Server-side rendering, Three.js loaded only when the 3D view is opened, optimized images (webp, `srcset`), compressed models (brotli/gzip), keyboard and screen reader support, and `prefers-reduced-motion`.
- **Secure.** Communication with Medusa goes only through the Astro server (the key never reaches the browser), 3D models are served through signed URLs, all input is validated, and no admin keys are used.
- **Tested.** Over 870 unit and contract tests (Vitest) and E2E tests (Playwright) for both modes, including the scenario with Medusa unavailable.

## Screenshots

| Catalog with filters | Product page |
|---|---|
| ![Catalog: category, size and color filters, product grid](docs/screenshots/catalog.png) | ![Product page: gallery, color and size variants](docs/screenshots/product.png) |
| **Cart with a custom design** | **Checkout** |
| ![Cart: line item with a 3D design and order summary](docs/screenshots/cart.png) | ![Checkout: details, shipping, payment methods and summary](docs/screenshots/checkout.png) |

<p align="center">
  <img src="docs/screenshots/mobile-product.png" alt="Product page on a phone" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-catalog.png" alt="Running category on a phone" width="260">
</p>

## Quick start (demo data)

Requirements: **Node.js 22.23.4+** and npm.

```bash
git clone https://github.com/pfulara/astro-medusa-storefront-v2.git
cd astro-medusa-storefront-v2
npm install
npm run dev
```

The store runs at `http://localhost:4321`. Without a `.env` file it uses demo data.

> **3D models are not included in the repository.** The license of the demo models is unconfirmed, so a fresh clone has no `private/` directory. The store works normally without it: products show the photo gallery instead of the 3D view, and tests that need the model files are skipped. To enable 3D:
>
> - **with Medusa:** paste the URL of a `.glb` file into the product's `model_3d` metadata ([details](#3-add-metadata-optional)),
> - **in demo mode:** put GLB files in `private/models/sneakers/` under the names, sizes and part mapping listed in [`src/data/models/manifest.json`](src/data/models/manifest.json) (conventions: [docs/3d-assets.md](docs/3d-assets.md)).

## Connecting to Medusa

The storefront works with an **unmodified Medusa v2** (tested on version 2.23): it needs no custom modules, plugins or changes to `medusa-config.ts`. You configure everything in the admin dashboard.

### 1. Start Medusa

If you don't have a backend yet, create one following the [Medusa documentation](https://docs.medusajs.com/learn/installation):

```bash
npx create-medusa-app@latest
```

The admin dashboard then runs at `http://localhost:9000/app`.

The storefront talks to Medusa from the Astro server, not from the browser, so **you don't need to add its address to `STORE_CORS`**.

### 2. Set up the store in the Medusa admin

| What | Where in the admin | Why |
|---|---|---|
| **Publishable key** | Settings → Publishable API Keys | The storefront identifies itself with it in the Store API. The key must be linked to a sales channel. |
| **Sales channel** | Settings → Sales Channels | The store only sees products from the channel linked to the key. |
| **Region** with currency and countries | Settings → Regions | Prices and the cart are calculated in the **first** region on the list. The region's countries are the countries available in the address form. |
| **Stock location and shipping options** | Settings → Locations & Shipping | Without a shipping option serving the region's countries, Checkout shows no shipping. |
| **Payment providers** in the region | Settings → Regions | The methods to choose from in Checkout. The default `pp_system_default` (manual payment) is enough to place an order. Providers that require card details or a redirect (e.g. Stripe) are not supported. |
| **Products** | Products | Must be **published**, assigned to the channel, have a **price in the region's currency** and stock. Add images in the Media section; the first one is the thumbnail. |
| Categories and collections (optional) | Products → Categories / Collections | They appear in the catalog and on the homepage. |

### 3. Add metadata (optional)

Medusa has no fields for a 3D model, a category image or SEO, so the store reads them from the native **Metadata** editor (key → value). All of them are optional, and an invalid value does not break the page: it is skipped with a warning in the server log.

| Entity | Key | Value |
|---|---|---|
| product | `model_3d` | A file URL `https://…/model.glb` from any public host (S3, Supabase Storage, CDN), max 64 MB. Meshes named `Upper`, `Sole`, `Midsole`, `Laces`, `Tongue`, `Logo`, `Accents` enable the customizer; other names give a 3D preview only. |
| product | `customizer` | JSON with the allowed zone colors and colorways. Without it the customizer uses the default palette. Format: [technical guide](docs/technical-guide.md#metadatacustomizer-medusa-and-mock). |
| product | `brand` | Brand, shown on the product page and in structured data. |
| product, category, collection | `seo_title`, `seo_description` | Custom title and description for search engines. Without them the store uses the name and description. |
| category | `image`, `image_alt` | Category tile image and its alt text. Without them the tile shows the thumbnail of the first product. |
| collection | `description` | Collection description. |
| collection | `product_ids` | A list of product IDs in the chosen order (a product can belong to several collections). Without it, the native product-to-collection assignment applies. |

**"Custom" variant for custom designs (optional).** When a product with the customizer has the value `Custom` in its Color option and variants such as "Custom / EU 41" in successive sizes, a shoe with a custom design goes into the cart and the order on the Custom variant, with its own price and stock. In the admin it is then immediately visible that the order is for a custom design. Custom variants do not appear as a regular color, in filters or in the "from …" price. You add them in the admin (Products → product → Options and Variants). Without them, the design goes into the cart on the base color variant, with its price.

### 4. Configure the storefront

```bash
cp .env.example .env
```

Fill in the `.env` file:

```env
BACKEND_URL=http://localhost:9000
PUBLISHABLE_KEY=pk_...

# Recommended in production:
SITE_URL=https://your-store.example
MODEL_URL_SECRET=<output of: openssl rand -base64 48>
```

`medusa` mode is enabled only when **both** variables, `BACKEND_URL` and `PUBLISHABLE_KEY`, are non-empty. If either is missing, the store falls back to demo data.

After changing `.env`, restart `npm run dev`. In production, **rebuild the project** (`npm run build`) if you change `BACKEND_URL` or `SITE_URL`: both addresses are read at build time (Medusa image optimization, SEO URLs).

### 5. Customize the homepage content

The Store API does not expose editorial content, so the hero, homepage sections, banners and the code in the announcement bar live in [`src/data/mock/homepage.json`](src/data/mock/homepage.json) and [`promotions.json`](src/data/mock/promotions.json). Sections refer to Medusa collections by `handle`.

- A section whose collection does not exist in Medusa is skipped.
- If no collection matches, the page shows an automatic section with the newest products, so a new, empty store also looks right.
- The discount code in the banner is only text. Check that it exists in your Medusa.

### 6. Check that it works

Open `http://localhost:4321`. The homepage and `/explore` should show products from Medusa. Then walk through the full flow: product → variant → cart → Checkout → shipping → payment → "Place order". The order appears in the Medusa admin (Orders). To check the customer account, register at `/account/register`, place an order while signed in and open `/account/orders`.

| Symptom | Most common cause |
|---|---|
| "We can't load the store right now" (HTTP 503) | Medusa is not running at `BACKEND_URL` or the key is invalid. Details are in the Astro server log. |
| No products | Products are not published or do not belong to the sales channel linked to the key. |
| Product without a price, cannot be added | No price in the currency of the first region. |
| No shipping options in Checkout | No shipping option serves the country in the address, or a stock location is missing. |
| Medusa images are not optimized | The project was built with a different `BACKEND_URL`. Rebuild it. |
| Product has no 3D view | `model_3d` is not an `https://` URL (`http://` works only for the host from `BACKEND_URL`), the file is over 64 MB or it is not a valid GLB. The reason is in the log. |
| `/sitemap.xml` returns 404, no canonical | `SITE_URL` was not set before the build. |
| Customer account shows no orders | The account shows orders placed while signed in (the cart is assigned to the account). An order placed as a guest does not appear in the account. |
| "We couldn't place your order" | Medusa rejected the cart completion (e.g. out of stock or the payment provider declined authorization). Details are in the storefront and Medusa server logs. |
| Sign-in: "integration is not available" | MFA or email verification is enabled for customers in Medusa. The storefront does not support this. |

### Customer account

The customer account (`/account`) works without any configuration on the Medusa side, through the default email + password auth provider (`emailpass`). It requires no plugins or backend changes. The account icon in the header leads to sign-in or, once signed in, to the account.

| Section | URL | What the customer sees and can do |
|---|---|---|
| **Sign-in and registration** | `/account/login`, `/account/register` | Creates an account (first name, last name, email, password of at least 8 characters) and signs in. On success, returns to the page they came from, e.g. Checkout. |
| **Overview** | `/account` | The three most recent orders, profile details and shortcuts to the other sections. |
| **Orders** | `/account/orders` | Orders list, newest first, 10 per page, with status and total. |
| **Order details** | `/account/orders/{id}` | Items including the 3D design, status, address and shipping method, discounts, totals and return status. |
| **Returns** | `/account/returns` | Orders with a requested or received return, and refunds (full and partial). |
| **Profile** | `/account/profile` | Edit first name, last name and phone. Email is read-only. |
| **Addresses** | `/account/addresses` | Address book: add, edit, delete and choose a default address. Countries come from the Medusa regions. |
| **Sign out** | "Sign out" button | Ends the session and detaches the cart from the browser. |

Order statuses are customer-friendly: "Processing", "Being prepared", "Ready to ship", "Shipped", "Delivered" (and their partial variants), "Completed", "Refunded", "Canceled" and "Action needed". They are derived from the order, fulfillment and payment status in Medusa.

**Shopping while signed in.** On sign-in and registration the current cart is assigned to the account, so the order later appears in the customer's history. Checkout is prefilled with profile data and the default address, and the "Saved addresses" field lets the customer pick another address from the book. Account data only fills an empty form and sends nothing automatically.

**In demo mode** (without Medusa) only the account icon and a sign-in dialog are shown, explaining that accounts require Medusa. The form is disabled, and the other account pages redirect to sign-in.

**Security.**

- The session is a Medusa token in an httpOnly cookie, valid for 1 day by default. The token never reaches browser code or logs.
- When the session expires, the customer is sent to sign-in and then back to the page they were on.
- A customer sees only their own orders. Other people's orders, or guest orders, return 404.
- Forms work without JavaScript and are protected against cross-site submission.
- Invalid credentials produce a single message that does not reveal whether the account exists.

**Limitations that come from default Medusa:**

- **No password reset.** Medusa does not send emails without additional code.
- **No email or password change.**
- **Returns are view-only.** Customers do not request them in the store; support staff create them in the Medusa admin.
- **No MFA or email verification.** If you enable them in Medusa, sign-in will stop working.

Technical details: [technical guide, "Customer account" section](docs/technical-guide.md#customer-account-stage-17).

## Browser agents (WebMCP)

In browsers with [WebMCP](https://developer.chrome.com/docs/ai/webmcp), the store gives an AI agent working in the customer's tab its own tools, so it does not have to guess where to click. It works in both modes and needs no changes in Medusa.

| Where | Tools |
|---|---|
| Every page | `search_products`, `get_product`, `open_page`, `get_cart`, `add_to_cart`, `update_cart_item` |
| Product with the customizer | `customize_sneaker`, `add_custom_design_to_cart` |
| Checkout | `get_checkout`, `set_delivery_details`, `select_shipping_option` |
| Checkout, with Medusa only | `select_payment_method`, `request_order_confirmation` (or `place_order`, see below) |
| Every page, signed-in customer | `get_orders` |

**Try it locally**

1. Open `chrome://flags/#enable-webmcp-testing` in Chrome, set it to Enabled and relaunch the browser.
2. Run `npm run dev` and open `http://localhost:4321`.
3. Open DevTools → Application → WebMCP. The panel lists the tools of the current page and lets you run them by hand, e.g. `search_products` with `{"query": "runner", "in_stock": true}`.

An agent that supports WebMCP finds the tools on its own. You can ask it, for example: *"Find running shoes in size 42, add a pair to my bag and prepare the checkout."* The available tools change with the page, so the agent opens the checkout with `open_page` first.

**Enable it in production.** The store must run on HTTPS. WebMCP is an origin trial in Chrome and Edge: register your domain with each of them and put the tokens, comma-separated, in `WEBMCP_ORIGIN_TRIAL_TOKENS`. Tokens expire and need renewing.

**Who places the order.** By default the customer does, and the agent can only ask for it: `request_order_confirmation` opens a dialog with the items, address, payment and total, and the order is placed after the customer clicks "Place order". In demo mode there is no such tool. The store cannot tell a person from an agent that controls their mouse, so this protects the tools, not the whole browser.

With `WEBMCP_PLACE_ORDER=true` the agent completes the purchase itself: `place_order` replaces the dialog. The agent must give the total the customer agreed to, and the order is not placed if the total or any other detail changed. The store then does not check whether the customer agreed — it relies on the agent and the browser — so turn it on only if you accept that.

Details: [technical guide, "WebMCP" section](docs/technical-guide.md#webmcp-tools-for-browser-agents).

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `BACKEND_URL` | for `medusa` mode | Medusa backend URL, e.g. `https://api.your-store.example`. |
| `PUBLISHABLE_KEY` | for `medusa` mode | Publishable key from the Store API. **Never** use an admin key or token. |
| `SITE_URL` | recommended | Public store URL. Without it, canonical URLs, Open Graph, structured data and `sitemap.xml` are omitted. |
| `MODEL_URL_SECRET` | recommended | Signing secret for 3D model URLs, shared by all instances. Without it, the server generates a random secret at startup and the URLs stop working after a restart. |
| `WEBMCP_ORIGIN_TRIAL_TOKENS` | no | WebMCP origin trial tokens for your domain, comma-separated (Chrome, Edge). Without them agents see the store's tools only in browsers with WebMCP enabled by a flag. |
| `WEBMCP_PLACE_ORDER` | no | `true` lets a browser agent place an order without the customer's confirmation dialog. Off by default. |

Variables are read only on the server. Only the WebMCP tokens are, by design, part of the page.

## Deployment

The project uses the `@astrojs/node` adapter (standalone mode), so it runs on any host with Node.js: VPS, Docker, PaaS.

```bash
npm ci
npm run build          # output in dist/, 3D model compression in the prebuild steps
HOST=0.0.0.0 PORT=4321 node dist/server/entry.mjs
```

Run the server **from the project directory** and, if you use local 3D models, deploy the `private/` directory together with `dist/`. One build serves both modes: the mode is chosen at startup based on environment variables.

## Commands

| Command | Action |
|---|---|
| `npm run dev` | development server (`http://localhost:4321`) |
| `npm run build` | production build |
| `npm run preview` | preview the build |
| `npm run check` | type checking (`astro check`) |
| `npm test` | unit and contract tests (Vitest) |
| `npm run test:e2e` | E2E tests (Playwright) in demo mode and with Medusa unavailable; one-time setup: `npx playwright install chromium` |
| `npm run models:compress` | manual 3D model compression (e.g. after replacing a GLB file) |

Tests do not require a running Medusa: `medusa` mode is verified against an HTTP mock of the Store API.

## How it is built

| Area | Technology |
|---|---|
| Framework, routing, SSR | Astro 7 + `@astrojs/node` |
| Language | TypeScript (strict) |
| Styles | Tailwind CSS 4 with a custom token system |
| 3D | Three.js (GLTFLoader, Draco, meshopt) |
| E-commerce backend | Medusa.js v2 Store API (optional) |
| Tests | Vitest, Playwright |

```text
Astro pages and components
          │  (don't know where the data comes from)
          ▼
Store services: catalog · cart · checkout · account · SEO
          │
          ▼
   Adapter factory ── BACKEND_URL + PUBLISHABLE_KEY?
      ┌───────┴────────┐
      ▼                ▼
 Mock adapter     Medusa adapter
 (local JSON)     (Store API v2)
      └───────┬────────┘
              ▼
   Shared domain types
```

Both adapters use a single Store API response mapper, so demo mode and Medusa mode behave the same. Architecture details, decisions and limitations are described in the **[technical guide](docs/technical-guide.md)**.

## Demo scope

In demo mode (without Medusa), Checkout ends with a summary stating that this is a demo. With Medusa, the order is created through the payment provider from the region, but the storefront does **not** collect card details, capture payments or redirect to a payment operator. Payment and completion calls are allowed only in the Medusa checkout adapter; tests that scan the source code enforce this. There is also no admin dashboard (the Medusa admin serves that role). The customer account is view-only: it does not request returns.

## Documentation

- [Technical guide](docs/technical-guide.md): architecture, catalog, product page, 3D, customizer, cart, Checkout, customer account, SEO, design system
- [3D models](docs/3d-assets.md): file conventions, performance budget, quality control
- [QA report](docs/qa-report.md): test and audit results
- [Demo data](src/README.md): description of the files in `src/data/mock/`

## Asset notes

The FORME brand is fictional. Some demo images (hero, campaigns, Care Kit) come from Unsplash and show other brands' logos, and the 3D demo models are not part of the repository because their license is unconfirmed. **Replace the images with your own materials and use your own 3D models before launching the store publicly.**
