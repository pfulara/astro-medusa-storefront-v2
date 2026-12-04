import type { CheckoutFieldErrors } from "@/lib/store/checkout/details";
import type { CartNotice } from "@/lib/store/types";
import type { CheckoutView } from "./view";

/**
 * `POST /api/checkout` protocol — types shared by client and server.
 *
 * `cartToken` and `checkoutToken` are used only when the state belongs to
 * the browser (`persistence: "client"`, mock mode: cart in localStorage,
 * checkout in sessionStorage). In medusa mode the cart is identified by an
 * httpOnly cookie, and the checkout data is stored in the Medusa cart.
 *
 * `place-order` (stage 18) works only in medusa mode: it names the payment
 * provider from the region list — without payment data. The response contains the address
 * confirmation page.
 */

export const CHECKOUT_API_PATH = "/api/checkout";
/** sessionStorage key of the mock checkout state (personal data — only for the tab session). */
export const CHECKOUT_STORAGE_KEY = "forme:checkout";

/** Read and data-preparation actions — the response is always the current checkout view. */
export type CheckoutDataAction =
  | { action: "load" }
  | { action: "update-details"; details: Record<string, unknown> }
  | { action: "select-shipping"; optionId: string };

export type PlaceOrderAction = { action: "place-order"; paymentProviderId: string };

export type CheckoutAction = CheckoutDataAction | PlaceOrderAction;

export type CheckoutRequest = CheckoutAction & { cartToken: string | null; checkoutToken: string | null };

export interface CheckoutSuccessResponse {
  ok: true;
  checkout: CheckoutView;
  /** State to remember in sessionStorage; `null` with `persistence: "server"` or no state. */
  token: string | null;
  persistence: "client" | "server";
  /** The mode places orders (Medusa); `false` — the demo ends at the summary. */
  placesOrders: boolean;
  notices: CartNotice[];
}

/** Response to `place-order`: the order was created, the browser moves to the confirmation. */
export interface CheckoutOrderResponse {
  ok: true;
  order: { id: string; displayId: string };
  redirect: string;
}

export interface CheckoutErrorResponse {
  ok: false;
  error: { code: string; message: string; fieldErrors?: CheckoutFieldErrors };
}

export type CheckoutResponse = CheckoutSuccessResponse | CheckoutOrderResponse | CheckoutErrorResponse;

/** Confirmation page of a placed order. */
export function orderConfirmationPath(orderId: string): string {
  return `/order/confirmed/${encodeURIComponent(orderId)}`;
}
