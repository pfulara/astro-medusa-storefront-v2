# QA report — stage 12

Date: 2026-12-02 · Scope: stage 12 quality assurance · Environment: macOS, Node 22, Chromium (Playwright 1.65, headless).

## Summary

| Type of verification | Result |
|---|---|
| **`mock` mode** | ✅ verified: unit tests + E2E of the whole flow from the homepage to Checkout |
| **Medusa: contract verification** | ✅ cart and checkout (Store API v2 HTTP mock: `tests/cart/fake-medusa.ts`) · ❌ **catalog is not implemented** (`not_implemented` skeleton) |
| **Medusa: unavailable backend** | ✅ E2E: error and 5xx status, no fallback to mock data |
| **Smoke test on a live Medusa** | ⛔ not performed: no test instance |

The project is **not fully verified in `medusa` mode**. It works in `mock` mode and is ready for cart and checkout integration. Before connecting a real backend, the Medusa catalog adapter has to be implemented (a separate stage is proposed).

## 1. Commands run and results

Results from the final run after all fixes:

| Command | Result |
|---|---|
| `npm run check` | 215 files, 0 errors, 0 warnings, 0 hints |
| `npm test` | 38 files, **618/618** tests |
| `npm run build` | OK; Vite warning about a chunk > 500 kB: `viewer.js` (Three.js, loaded on demand, see §6) |
| `npm run test:e2e` | build + **70/70** tests (projects `mock`, `responsive`, `medusa-down`) |
| `npx playwright test --repeat-each=3` | **210/210**: no flaky tests |

State before stage 12: check 0 errors, 612/612 tests, build OK.

## 2. Automated tests and coverage

**Vitest (`tests/`)**: mode selection (all env combinations, including whitespace); Store API mapper (products, variants, categories, collections, `invalid_data`); Money (smallest unit, formatting, ranges); catalog URL parser and serializer; variant validation; cart and checkout contract run on both adapters; persistence of the mock cart state; serialization and restoration of `SneakerDesign` and `designId`; Checkout data validation; Medusa errors (timeout, network, 4xx, 5xx); mock data integrity; GLB model quality; Checkout boundary guard.

**Playwright (`e2e/`)**, run against the built Node server in two instances from the same build:

| Project | Scenarios |
|---|---|
| `mock` | 1. Homepage → Explore → filter → product · 2. variant → cart → quantity → refresh → removal · 3–4. 3D view → color change → cart → refresh preserves `designId` · 6. Checkout: validation → details → address → shipping → summary, with no order button or message · 7. empty cart and checkout, product without 3D (Care Kit) · lazy-load of Three.js and GLB · 404 · canonical URL redirect · invalid API data (415, 400, 404, 413, 405) · no stack traces or envs in errors · SEO |
| `medusa-down` | 8. `BACKEND_URL` and `PUBLISHABLE_KEY` set, backend unreachable: catalog pages return 5xx and an error state without mock product names; cart and checkout with an existing cart id show an error state with "Try again" (`backend_unavailable` from a real network error); the API returns 5xx without revealing the URL and key |
| `responsive` | no horizontal overflow on 8 pages × 5 widths (360, 390, 768, 1280, 1536 px); a single `h1`; landmarks; `lang`; `alt` on every `img`; an accessible name for every field; no heading level skips; skip link as the first focus; visible focus on 25 consecutive elements of the product page; no animation under `prefers-reduced-motion` |

## 3. Checkout boundary check

Manual review of all Medusa calls (`src/lib/store/adapters/medusa/`). The storefront uses only:

- `GET/POST /store/carts`, `/store/carts/{id}`, `/store/carts/{id}/line-items[/{id}]`, i.e. the cart and line items,
- `POST /store/carts/{id}/shipping-methods`, i.e. shipping selection,
- `GET /store/shipping-options`, `POST /store/shipping-options/{id}/calculate`, i.e. shipping options and pricing,
- `GET /store/payment-providers`, i.e. **read-only** access to the provider list for display.

There are **no** calls to: `/complete`, payment collections, payment sessions, payment authorization and capture, `/store/orders` or redirects to a payment operator. The lack of completion results from the lack of implementation, not from hiding a button. The `/api/checkout` protocol has only the actions `load`, `update-details`, `select-shipping`, and other actions (`complete`, `place-order`, `create-payment-session`) get 400 (E2E). There is no confirmation page or order-placed message (E2E and the source test).

**Guard hardening** (`tests/cart/no-order-calls.test.ts`): new patterns (`/payment-collection`, `/capture`, `/authorize`), an **allowlist of Store API endpoints** (a new endpoint has to be added deliberately) and a check of the dynamic `cartPath()` suffixes. Effectiveness was verified with a temporary file containing forbidden endpoints: the test reported both violations, and the file was removed.

## 4. Issues found and fixed

| # | Issue | Severity | Fix |
|---|---|---|---|
| 1 | Canonical, `og:url` and `og:image` pointed to `http://localhost:…`. Without `site` in the config, Astro ignores the untrusted Host header and substitutes `localhost`, so in production every product page would have a wrong canonical | high (SEO) | `src/lib/seo.ts`: absolute URLs only from `site`, omitted without it. Canonical also added on `/`, `/explore` and in collections. **Set `site` before deployment.** |
| 2 | The homepage announced "3D customizer coming soon", although the customizer has worked since stage 09 | medium (misleading content) | label removed (`EditorialSection`, `index.astro`; example in the style guide) |
| 3 | `GET` and `PUT` on `/api/cart` and `/api/checkout` returned 404 | low (HTTP) | 405 with an `Allow: POST` header (`methodNotAllowed()` in `src/lib/cart/server.ts`) |

## 5. Responsiveness and accessibility

Automatic (see §2): overflow, semantics, labels, focus, `prefers-reduced-motion`. Token contrast was verified with a script in stage 02 (table in README → Design system). The 3D view always has an alternative: the photo gallery is visible by default, a Photos | 3D toggle, and a fallback when WebGL is missing or the model fails (stage 08).

Outside the scope of automation: a screen reader test (VoiceOver/NVDA) and a contrast audit of content over hero images. Recommended before public use.

## 6. Performance

Measured in Playwright (390 px viewport, local server, no throttling, so values are indicative):

| Page | JS | CSS | Images | CLS | LCP |
|---|---|---|---|---|---|
| `/` | 6,6 KB | 54 KB | 145 KB | 0,000 | 496 ms |
| `/explore` | 6,6 KB | 54 KB | 118 KB | 0,003 | 284 ms |
| `/products/urban-runner` | 34,8 KB | 54 KB | 65 KB | 0,054 | 268 ms |
| `/cart` | 9,3 KB | 54 KB | — | 0,012 | 220 ms |
| `/checkout` | 19,2 KB | 54 KB | — | 0,094 | 168 ms |

- Three.js (`viewer.js`, 674 KB uncompressed) and the GLB file load **only after the 3D view is opened**. A product page without 3D downloads no 3D code (E2E).
- Models: 12 GLB files, 29 MB in total, 2.4 MB on average, the largest 4.5 MB (`velocity-knit`).
- Viewer cleanup: after 5 Photos ↔ 3D switches there is 1 canvas in the DOM. The code disposes geometry, materials, textures, PMREM and listeners (`src/lib/three/scene.ts`, `viewer.ts`).
- Lighthouse was not run (no such tool in the project).

## 7. SEO and security

- Unique title and description for products (E2E); `noindex` for the cart, checkout, 404 and style guide.
- `BACKEND_URL`, `PUBLISHABLE_KEY` and the `x-publishable-api-key` header **do not appear in `dist/client`** (grep). No secrets in repository files; `.env` is in `.gitignore`, and `.env.example` has empty values.
- Endpoints: `Content-Type: application/json` required (a cross-site form gets 415), body limit (413), input validation (400), 405 for other methods.
- Server logs: method, path, error code and cart id. No tokens, email addresses or address data.

## 8. Limitations and risks

1. **The Medusa catalog is not implemented.** In `medusa` mode the homepage, Explore, collections and product pages show an error state (503), and adding to the cart returns an error, because product validation goes through the catalog. Recommendation: a separate "Medusa catalog adapter" stage. Variant option filters and sorting by price have no equivalent in the Store API (README → Catalog → Medusa mode).
2. **No smoke test on a live Medusa.** The assumptions from README → Checkout (amounts in major units, `fields` parameters, `shipping_option_id`) need confirmation on a real backend.
3. **`site` is not set.** Until a domain is chosen, pages have no canonical or `og:image`.
4. **Security headers** (CSP, HSTS, `X-Content-Type-Options`) are not set. They belong to the hosting layer, which has not been chosen.
5. **Assets:** the license of the GLB models (AI-generated) and of the Unsplash images with logos needs confirmation before public use (README → Demo data).
6. The checkout CLS of 0.094 is close to the 0.1 threshold (swap from loading to ready state).
7. No CI. E2E tests require a one-time `npx playwright install chromium` and network access on the first build (fonts, images).

## 9. Confirmation

The storefront code **contains no path for completing an order or initiating a payment** in any mode. This is confirmed by the manual review (§3), the hardened source test with an endpoint allowlist, and the E2E tests of the Checkout flow and the API protocol.
