import type {
  Cart,
  CartNotice,
  CatalogQuery,
  CatalogResult,
  Checkout,
  CheckoutDetails,
  Customer,
  CustomerAddress,
  CustomerAddressInput,
  CustomerCredentials,
  CustomerOrder,
  CustomerOrderList,
  CustomerProfileInput,
  CustomerRegistrationInput,
  CustomerSession,
  HomepageContent,
  PlacedOrder,
  Product,
  ProductCategory,
  ProductCollection,
  ProductList,
  ProductQuery,
  Promotion,
  RemoveLineItemInput,
  Review,
  ReviewQuery,
  UpdateLineItemInput,
} from "./types";
import type { SavedSneakerDesign } from "@/lib/three/design-schema";

/**
 * Data source contracts. Each source has an implementation per mode, and the UI
 * uses only services (`services/`), never the sources directly.
 *
 * All methods report errors as `StoreError` — they never return
 * empty results in place of an error.
 */

/** Catalog data — mapped from the Medusa Store API in `medusa` mode. */
export interface CatalogSource {
  /** Result order: with `ids` — the order of the identifiers; with `collectionId` — the collection order. */
  listProducts(query?: ProductQuery): Promise<ProductList>;
  /** @throws StoreError("not_found") */
  getProductByHandle(handle: string): Promise<Product>;
  listCategories(): Promise<ProductCategory[]>;
  listCollections(): Promise<ProductCollection[]>;
  /** @throws StoreError("not_found") */
  getCollectionById(id: string): Promise<ProductCollection>;
  /** @throws StoreError("not_found") */
  getCollectionByHandle(handle: string): Promise<ProductCollection>;
  /**
   * Catalog browsing: search, filters, sorting, pagination and facets.
   * Facets are computed within `collectionId` (or the whole catalog).
   * @throws StoreError("not_found") for a nonexistent collection.
   */
  searchCatalog(query: CatalogQuery): Promise<CatalogResult>;
}

/**
 * Merchandising content (homepage, campaigns, promotions). These are NOT
 * Medusa Store API resources — eventually they come from a CMS or a custom module.
 */
export interface MerchandisingSource {
  getHomepageContent(): Promise<HomepageContent>;
  listPromotions(): Promise<Promotion[]>;
}

/** Customer reviews — Medusa has no native reviews module. */
export interface ReviewsSource {
  listReviews(query?: ReviewQuery): Promise<Review[]>;
}

/** Line item added by the service — after validating the variant, quantity and design. */
export interface CartAddition {
  variantId: string;
  quantity: number;
  design: SavedSneakerDesign | null;
}

/**
 * Cart operation result. `token` identifies the cart in the source and is opaque to
 * higher layers: in Medusa it is the `cart_id`, in mock — the
 * serialized line item state. `null` = no cart (nothing to remember).
 */
export interface CartResult {
  cart: Cart;
  token: string | null;
  notices: CartNotice[];
}

/**
 * Cart — the same contract in both modes. Where to store the token is given by
 * `persistence`: `client` — the browser (localStorage, mock), `server` —
 * an httpOnly cookie set by an endpoint (Medusa).
 *
 * The contract deliberately does NOT include cart completion, orders or payments.
 */
export interface CartSource {
  readonly persistence: "client" | "server";
  /** Current cart; unknown / stale token → empty cart (without creating one in the source). */
  retrieve(token: string | null): Promise<CartResult>;
  /** The same variant with the same design increases the quantity of the existing line item. @throws StoreError("insufficient_inventory") */
  addLineItem(token: string | null, input: CartAddition): Promise<CartResult>;
  /** @throws StoreError("not_found" | "insufficient_inventory") */
  updateLineItem(token: string | null, input: UpdateLineItemInput): Promise<CartResult>;
  /** @throws StoreError("not_found") */
  removeLineItem(token: string | null, input: RemoveLineItemInput): Promise<CartResult>;
  clear(token: string | null): Promise<CartResult>;
}

export interface CheckoutResult {
  checkout: Checkout;
  /**
   * Checkout state to be remembered by the browser (only `persistence:
   * "client"`, mock mode — sessionStorage); `null` = nothing to remember.
   */
  token: string | null;
  notices: CartNotice[];
}

/** Input tokens: the cart (`CartResult.token`) and the checkout state (`CheckoutResult.token`). */
export interface CheckoutTokens {
  cart: string | null;
  checkout: string | null;
}

/**
 * Checkout — preparing purchase data and (stage 18) placing the order.
 *
 * `placesOrders: false` (mock) — the demo ends at the summary, and
 * `placeOrder` / `getPlacedOrder` throw `StoreError("not_configured")`.
 * In `medusa` mode an order is created only with the payment provider
 * configured in the backend; the storefront does not collect payment data,
 * does not capture payments and does not redirect to a payment operator.
 */
export interface CheckoutSource {
  readonly persistence: "client" | "server";
  readonly placesOrders: boolean;
  load(tokens: CheckoutTokens): Promise<CheckoutResult>;
  /** The data has already been validated by the service (format and cart region country). @throws StoreError("cart_empty") */
  updateDetails(tokens: CheckoutTokens, details: CheckoutDetails): Promise<CheckoutResult>;
  /** @throws StoreError("cart_empty" | "checkout_incomplete" | "shipping_unavailable") */
  selectShippingOption(tokens: CheckoutTokens, optionId: string): Promise<CheckoutResult>;
  /**
   * Places an order from the cart with the details, shipping and the given payment provider
   * (must belong to the cart's region). A completed cart ceases to exist for
   * checkout — retrying throws `cart_empty`.
   * @throws StoreError("cart_empty" | "checkout_incomplete" | "invalid_input" | "order_rejected" | "not_configured")
   */
  placeOrder(tokens: CheckoutTokens, paymentProviderId: string): Promise<PlacedOrder>;
  /**
   * Order for the confirmation page. Access is controlled by the layer above
   * (the cookie of the most recently placed order). @throws StoreError("not_found" | "not_configured")
   */
  getPlacedOrder(orderId: string): Promise<CustomerOrder>;
}

export interface OrderListQuery {
  limit: number;
  offset: number;
}

/**
 * Customer account (stage 17). `token` is the session from `login` / `register`
 * (opaque; in Medusa — the customer JWT). Input data has already been validated
 * by the service.
 *
 * The contract deliberately does NOT include placing orders, creating returns, order transfer
 * or password reset. `available: false` — a mode without accounts (mock): every
 * method throws `StoreError("not_configured")`.
 *
 * An expired or invalid session → `StoreError("unauthorized")`.
 */
export interface CustomerSource {
  readonly available: boolean;
  /** @throws StoreError("unauthorized") on invalid credentials (no distinction: no account / wrong password). */
  login(credentials: CustomerCredentials): Promise<CustomerSession>;
  /** @throws StoreError("account_exists") */
  register(input: CustomerRegistrationInput): Promise<CustomerSession>;
  getCustomer(token: string): Promise<Customer>;
  updateProfile(token: string, input: CustomerProfileInput): Promise<Customer>;
  listAddresses(token: string): Promise<CustomerAddress[]>;
  createAddress(token: string, input: CustomerAddressInput): Promise<CustomerAddress[]>;
  /** @throws StoreError("not_found") */
  updateAddress(token: string, addressId: string, input: CustomerAddressInput): Promise<CustomerAddress[]>;
  /** @throws StoreError("not_found") */
  deleteAddress(token: string, addressId: string): Promise<CustomerAddress[]>;
  /** Countries (ISO codes, lowercase) the store delivers to — the scope of address book addresses. */
  listCountries(): Promise<{ code: string; name: string }[]>;
  /** Newest first. */
  listOrders(token: string, query: OrderListQuery): Promise<CustomerOrderList>;
  /** Orders with line items (for the returns summary), newest first, at most `limit`. */
  listOrdersWithItems(token: string, limit: number): Promise<CustomerOrder[]>;
  /** Someone else's or a nonexistent order → @throws StoreError("not_found"). */
  getOrder(token: string, orderId: string): Promise<CustomerOrder>;
  /** Assigns the cart to the customer (without creating an order). */
  attachCart(token: string, cartId: string): Promise<void>;
}

export interface StoreSources {
  mode: "mock" | "medusa";
  cart: CartSource;
  checkout: CheckoutSource;
  catalog: CatalogSource;
  merchandising: MerchandisingSource;
  reviews: ReviewsSource;
  customer: CustomerSource;
}
