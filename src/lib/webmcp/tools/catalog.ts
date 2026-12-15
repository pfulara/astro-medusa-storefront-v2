import { CATALOG_SORTS } from "@/lib/catalog/url-state";
import { getProductHref, getProductVariantHref } from "@/lib/store/product";
import type { ReadStore } from "../fetch-json";
import { ToolInput, ToolInputError } from "../input";
import type { WebMcpTool } from "../register";
import { awaitingUserError } from "../user-gate";

/** Finding products and moving the user around the store. */

const FILTER_KEYS = ["query", "categories", "collection", "colors", "sizes", "in_stock", "customizable", "sort", "page"] as const;
const PAGES = ["home", "catalog", "product", "cart", "checkout", "orders", "sign_in"] as const;
const MAX_PAGE = 1000;

const textList = (description: string) => ({ type: "array", items: { type: "string" }, description });

const FILTER_SCHEMA = {
  query: { type: "string", description: "Words from the product name or description." },
  categories: textList("Category handles from filters.categories."),
  collection: { type: "string", description: "One collection handle from filters.collections." },
  colors: textList("Color names from filters.colors."),
  sizes: textList("Sizes from filters.sizes."),
  in_stock: { type: "boolean", description: "Only products that can be bought now." },
  customizable: { type: "boolean", description: "Only products with the 3D color customizer." },
  sort: { type: "string", enum: [...CATALOG_SORTS] },
  page: { type: "integer", minimum: 1 },
};

/** Parameter names as in the catalog URL (`src/lib/catalog/url-state.ts`); the server normalizes the values. */
function catalogParams(input: ToolInput): URLSearchParams {
  const params = new URLSearchParams();
  const query = input.optionalText("query");
  if (query) params.set("q", query);
  for (const [key, name] of [["categories", "category"], ["colors", "color"], ["sizes", "size"]] as const) {
    for (const value of input.list(key)) params.append(name, value);
  }
  if (input.flag("in_stock")) params.set("availability", "in-stock");
  if (input.flag("customizable")) params.set("customizable", "true");
  const sort = input.choice("sort", CATALOG_SORTS);
  if (sort) params.set("sort", sort);
  const page = input.integer("page", { min: 1, max: MAX_PAGE });
  if (page !== null) params.set("page", String(page));
  return params;
}

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Only known store pages — a tool never navigates to an address given by the agent. */
export function pagePath(raw: unknown): string {
  const input = ToolInput.read(raw, ["page", "handle", "variant_id", "filters"]);
  const page = input.choice("page", PAGES);
  if (page === null) throw new ToolInputError(`"page" is required: ${PAGES.join(", ")}.`);
  if (page !== "product" && (input.has("handle") || input.has("variant_id"))) {
    throw new ToolInputError(`"handle" and "variant_id" apply only to page "product".`);
  }
  if (page !== "catalog" && input.has("filters")) throw new ToolInputError(`"filters" applies only to page "catalog".`);
  switch (page) {
    case "home":
      return "/";
    case "catalog": {
      const filters = ToolInput.read(typeof raw === "object" && raw !== null ? Reflect.get(raw, "filters") : null, FILTER_KEYS);
      const collection = filters.optionalText("collection");
      return withQuery(collection ? `/collections/${encodeURIComponent(collection)}` : "/explore", catalogParams(filters));
    }
    case "product": {
      const handle = input.text("handle");
      const variantId = input.optionalText("variant_id");
      return variantId ? getProductVariantHref({ handle }, variantId) : getProductHref({ handle });
    }
    case "cart":
      return "/cart";
    case "checkout":
      return "/checkout";
    case "orders":
      return "/account/orders";
    case "sign_in":
      return "/account/login";
  }
}

export interface CatalogToolDeps {
  read: ReadStore;
  /** Navigates after the tool result has been delivered. */
  navigate(path: string): void;
}

export function createCatalogTools(deps: CatalogToolDeps): WebMcpTool[] {
  return [
    {
      name: "search_products",
      description:
        "Search the sneaker store catalog. Returns up to 9 products per page with prices, colors and stock, plus every filter value the store knows. " +
        "Call it without arguments to list everything. Values listed in ignored_filters were not applied.",
      inputSchema: { type: "object", properties: FILTER_SCHEMA, additionalProperties: false },
      annotations: { readOnlyHint: true },
      execute: (raw, signal) => {
        const input = ToolInput.read(raw, FILTER_KEYS);
        const params = catalogParams(input);
        const collection = input.optionalText("collection");
        if (collection) params.set("collection", collection);
        return deps.read(withQuery("/api/catalog", params), signal);
      },
    },
    {
      name: "get_product",
      description:
        "Get one product: description, options, and all variants with variant_id, availability and price. " +
        "Use it to pick a variant_id for add_to_cart. When customizable is true, the user can design their own colors on the product page.",
      inputSchema: {
        type: "object",
        properties: { handle: { type: "string", description: "Product handle from search_products." } },
        required: ["handle"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      execute: (raw, signal) =>
        deps.read(`/api/products/${encodeURIComponent(ToolInput.read(raw, ["handle"]).text("handle"))}`, signal),
    },
    {
      name: "open_page",
      description:
        "Open a store page in this tab for the user. The page change replaces the available tools: " +
        "checkout tools work on page checkout, and design tools on the page of a customizable product.",
      inputSchema: {
        type: "object",
        properties: {
          page: { type: "string", enum: [...PAGES] },
          handle: { type: "string", description: "Product handle, required for page product." },
          variant_id: { type: "string", description: "Preselects a variant on page product." },
          filters: {
            type: "object",
            description: "Filters for page catalog, as in search_products.",
            properties: FILTER_SCHEMA,
            additionalProperties: false,
          },
        },
        required: ["page"],
        additionalProperties: false,
      },
      execute: async (raw) => {
        const blocked = awaitingUserError();
        if (blocked) return blocked;
        const path = pagePath(raw);
        deps.navigate(path);
        return { ok: true, opening: path };
      },
    },
  ];
}
