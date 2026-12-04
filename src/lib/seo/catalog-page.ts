import type { CatalogPageData } from "@/lib/catalog/catalog-page";
import { getProductHref } from "@/lib/store/product";
import type { ProductImage, SeoMetadata } from "@/lib/store/types";
import { getCatalogSeo } from "./catalog";
import { absoluteUrl, firstText, summarize, withPageNumber, type JsonLd } from "./core";
import { getSocialImage, type SocialImage } from "./social-image";
import { breadcrumbJsonLd, collectionPageJsonLd } from "./structured-data";

/**
 * Catalog page metadata (Explore, category page, collection) — shared by
 * `explore.astro` and `collections/[handle].astro`. Indexing rules: `./catalog.ts`.
 */

type CatalogPageOk = Extract<CatalogPageData, { status: "ok" }>;

export interface CatalogPageSeoInput {
  data: CatalogPageOk;
  basePath: string;
  site: URL | undefined;
  /** Scope name (collection / category / “Explore”) — page title and JSON-LD. */
  name: string;
  /** Scope description from the data (e.g. a category / collection description). */
  description: string | null;
  /** SEO overrides from the resource `metadata`. */
  seo?: SeoMetadata | null;
  /** Description when the resource has none. */
  fallbackDescription: string;
  /** Scope image (e.g. a category photo); without it — the thumbnail of the first product. */
  image?: ProductImage | null;
  /** Breadcrumbs from the home page to the current page (without the page number). */
  breadcrumb: readonly { label: string; href: string }[];
}

export interface CatalogPageSeo {
  title: string;
  description: string;
  noindex: false | "follow";
  canonical: string | null;
  prev: string | null;
  next: string | null;
  ogImage: SocialImage | null;
  jsonLd: JsonLd[];
}

export async function getCatalogPageSeo(input: CatalogPageSeoInput): Promise<CatalogPageSeo> {
  const { data, site } = input;
  const rules = getCatalogSeo({
    basePath: input.basePath,
    state: data.state,
    totalPages: data.totalPages,
    isCollection: data.collection !== null,
  });
  const page = data.state.page;
  const description = summarize(firstText(input.seo?.description, input.description) ?? input.fallbackDescription);
  const toAbsolute = (path: string | null) => (path ? absoluteUrl(path, site) : null);
  const canonical = toAbsolute(rules.canonicalPath);

  const firstProductImage = data.result.products.find((product) => product.thumbnail)?.thumbnail ?? null;
  const ogImage = rules.indexable ? await getSocialImage(input.image ?? firstProductImage, site, { maxWidth: 1200 }) : null;

  const jsonLd: JsonLd[] = [];
  if (rules.indexable && site && canonical) {
    jsonLd.push(
      collectionPageJsonLd({
        name: input.name,
        description,
        url: canonical,
        products: data.result.products.map((product) => ({
          name: product.title,
          url: new URL(getProductHref(product), site).href,
        })),
        startPosition: (page - 1) * data.pageSize + 1,
      }),
      breadcrumbJsonLd(input.breadcrumb.map((item) => ({ name: item.label, url: new URL(item.href, site).href }))),
    );
  }

  return {
    title: withPageNumber(input.seo?.title ?? input.name, page),
    description: page > 1 ? summarize(`Page ${page}. ${description}`) : description,
    noindex: rules.indexable ? false : "follow",
    canonical,
    prev: toAbsolute(rules.prevPath),
    next: toAbsolute(rules.nextPath),
    ogImage,
    jsonLd,
  };
}
