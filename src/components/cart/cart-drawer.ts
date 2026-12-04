import { openDrawer } from "@/components/ui/drawer";
import { readCartAdded, CART_ADDED_EVENT } from "./cart-events";
import { renderLine, renderSummary } from "./cart-render";

const DRAWER_ID = "cart-drawer";

let initialized = false;

export function initCartDrawer(): void {
  if (initialized) return;
  initialized = true;
  document.addEventListener(CART_ADDED_EVENT, (event) => {
    const detail = readCartAdded(event);
    const drawer = document.getElementById(DRAWER_ID);
    const root = drawer?.querySelector<HTMLElement>("[data-cart-drawer]");
    const template = drawer?.querySelector<HTMLTemplateElement>("template[data-cart-line-template='compact']");
    if (!detail || !root || !template) return;

    const list = root.querySelector<HTMLElement>("[data-cart-drawer-line]");
    const line = detail.cart.items.find((item) => item.id === detail.lineItemId);
    list?.replaceChildren(...(line ? [renderLine(template, line)] : []));
    const notices = root.querySelector<HTMLElement>("[data-cart-drawer-notices]");
    if (notices) notices.textContent = detail.notices.map((notice) => notice.message).join(" ");
    // Only the summary block — the line item has its own `total` slot.
    const summary = root.querySelector<HTMLElement>("[data-cart-drawer-summary]");
    if (summary) renderSummary(summary, detail.cart);
    openDrawer(DRAWER_ID);
  });
}
