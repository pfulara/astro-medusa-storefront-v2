/**
 * Static storefront configuration (brand, language, navigation).
 *
 * Navigation links point to stable target routes from the store data. The
 * `/collections/*` and `/explore` pages arrive in stages 05–06 — until then
 * they return 404 (a deliberate decision from stage 03/04, described in docs/technical-guide.md).
 */

export interface NavItem {
  label: string;
  href: string;
}

export const siteName = "FORME";

/** Storefront content language (`lang` attribute, price formatting). Mock content is in English. */
export const siteLocale = "en";

/** Open Graph locale (`og:locale`, format `language_COUNTRY`). */
export const siteOgLocale = "en_US";

/** Brand tagline in the home page title (`FORME — …`). */
export const siteTagline = "Considered sneakers for everyday movement";

/** Browser bar color (`theme-color`) — the page background color from the tokens (`--palette-paper`). */
export const siteThemeColor = "#f7f5f0";

export const siteDescription =
  "FORME — considered sneakers for everyday movement. Find your fit, explore the collection and make it your own.";

export const mainNavigation: readonly NavItem[] = [
  { label: "New arrivals", href: "/collections/new-arrivals" },
  { label: "Best sellers", href: "/collections/best-sellers" },
  { label: "Explore", href: "/explore" },
];
