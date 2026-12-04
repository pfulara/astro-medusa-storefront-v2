import type { CheckoutResult, CheckoutTokens, StoreSources } from "@/lib/store/contracts";
import { getStoreErrorMessage, httpStatusForStoreError, toStoreError } from "@/lib/store/errors";
import {
  CheckoutValidationError,
  loadCheckout,
  placeOrder,
  selectShippingOption,
  updateCheckoutDetails,
} from "@/lib/store/services/checkout";
import type { ImageResolver } from "@/lib/cart/view";
import { orderConfirmationPath, type CheckoutDataAction, type CheckoutRequest, type CheckoutResponse } from "./protocol";
import { parseCheckoutRequest } from "./request";
import { buildCheckoutView } from "./view";

/**
 * `POST /api/checkout` handling independent of Astro (testable without a server).
 * Does not log request bodies — they contain personal data.
 */

export interface CheckoutHandlerInput {
  body: unknown;
  /** Cart ID from the httpOnly cookie (`persistence: "server"` cart). */
  cartCookie: string | null;
  sources: StoreSources;
  locale: string;
  resolveImage: ImageResolver;
}

export interface CheckoutHandlerOutput {
  status: number;
  body: CheckoutResponse;
  /** Order just placed: the endpoint deletes the cart cookie and remembers the order. */
  placedOrderId?: string;
}

function run(request: CheckoutDataAction, tokens: CheckoutTokens, sources: StoreSources): Promise<CheckoutResult> {
  switch (request.action) {
    case "load":
      return loadCheckout(tokens, sources);
    case "update-details":
      return updateCheckoutDetails(tokens, request.details, sources);
    case "select-shipping":
      return selectShippingOption(tokens, request.optionId, sources);
  }
}

export async function handleCheckoutRequest(input: CheckoutHandlerInput): Promise<CheckoutHandlerOutput> {
  const persistence = input.sources.checkout.persistence;
  try {
    const request = parseCheckoutRequest(input.body);
    // Each mode reads state only from its own store — the data of the modes does not mix.
    const tokens: CheckoutTokens = {
      cart: input.sources.cart.persistence === "server" ? input.cartCookie : request.cartToken,
      checkout: persistence === "client" ? request.checkoutToken : null,
    };
    if (request.action === "place-order") {
      const order = await placeOrder(tokens, request.paymentProviderId, input.sources);
      return {
        status: 200,
        body: { ok: true, order: { id: order.id, displayId: order.displayId }, redirect: orderConfirmationPath(order.id) },
        placedOrderId: order.id,
      };
    }
    const result = await run(request, tokens, input.sources);
    return {
      status: 200,
      body: {
        ok: true,
        checkout: await buildCheckoutView(result.checkout, input.locale, input.resolveImage),
        token: persistence === "client" ? result.token : null,
        persistence,
        placesOrders: input.sources.checkout.placesOrders,
        notices: result.notices,
      },
    };
  } catch (error) {
    const storeError = toStoreError(error);
    console.error(`[checkout] request failed (${storeError.code}): ${storeError.message}`);
    const fieldErrors = error instanceof CheckoutValidationError ? error.fieldErrors : undefined;
    return {
      status: httpStatusForStoreError(storeError.code),
      body: {
        ok: false,
        error: {
          code: storeError.code,
          message: fieldErrors ? "Please check the highlighted fields." : getStoreErrorMessage(storeError.code),
          ...(fieldErrors ? { fieldErrors } : {}),
        },
      },
    };
  }
}
