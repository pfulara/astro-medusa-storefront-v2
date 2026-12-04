import type { JsonLd, JsonLdValue } from "./core";

/**
 * schema.org structured data (JSON-LD). Functions already take absolute URLs —
 * without a configured `site` pages do not generate blocks that require URLs.
 */

const CONTEXT = "https://schema.org";

export interface NamedLink {
  name: string;
  url: string;
}

export function organizationJsonLd(input: { name: string; url: string; description: string; logo?: string | null }): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    "@id": `${input.url}#organization`,
    name: input.name,
    url: input.url,
    description: input.description,
    ...(input.logo ? { logo: input.logo } : {}),
  };
}

/** WebSite with a search action (sitelinks search box) pointing to the catalog search. */
export function websiteJsonLd(input: { name: string; url: string; inLanguage: string; searchUrl: string | null }): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "WebSite",
    "@id": `${input.url}#website`,
    name: input.name,
    url: input.url,
    inLanguage: input.inLanguage,
    publisher: { "@id": `${input.url}#organization` },
    ...(input.searchUrl
      ? {
          potentialAction: {
            "@type": "SearchAction",
            target: { "@type": "EntryPoint", urlTemplate: input.searchUrl },
            "query-input": "required name=search_term_string",
          },
        }
      : {}),
  };
}

export function breadcrumbJsonLd(items: readonly NamedLink[]): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** List page (category / collection / Explore) with the products of the current page. */
export function collectionPageJsonLd(input: {
  name: string;
  description: string;
  url: string;
  products: readonly NamedLink[];
  /** Position of the first product of the current page in the whole list (pagination). */
  startPosition?: number;
}): JsonLd {
  const start = input.startPosition ?? 1;
  const items: JsonLdValue[] = input.products.map((product, index) => ({
    "@type": "ListItem",
    position: start + index,
    url: product.url,
    name: product.name,
  }));
  return {
    "@context": CONTEXT,
    "@type": "CollectionPage",
    name: input.name,
    description: input.description,
    url: input.url,
    mainEntity: { "@type": "ItemList", numberOfItems: items.length, itemListElement: items },
  };
}
