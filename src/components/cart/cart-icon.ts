import { CART_UPDATED_EVENT } from "@/lib/cart/protocol";
import { loadCart, readCartUpdate, syncAcrossTabs } from "./cart-client";
import { itemCountLabel } from "./cart-render";

/** Item counter in the cart icon — updated after every successful operation. */

function render(count: number): void {
  for (const icon of document.querySelectorAll<HTMLElement>("[data-cart-icon]")) {
    icon.setAttribute("aria-label", count > 0 ? `Bag, ${itemCountLabel(count)}` : "Bag, empty");
    const badge = icon.querySelector<HTMLElement>("[data-cart-count]");
    if (!badge) continue;
    badge.textContent = count > 9 ? "9+" : String(count);
    badge.hidden = count === 0;
  }
}

let initialized = false;

export function initCartIcons(): void {
  if (initialized) return;
  initialized = true;
  document.addEventListener(CART_UPDATED_EVENT, (event) => {
    const detail = readCartUpdate(event);
    if (detail) render(detail.cart.itemCount);
  });
  syncAcrossTabs();
  // A cart fetch error leaves the icon without a counter; details are shown by the cart page.
  void loadCart();
}
