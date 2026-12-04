import { CART_UPDATED_EVENT, type CartResponse } from "@/lib/cart/protocol";
import type { CartView } from "@/lib/cart/view";
import type { CartNotice } from "@/lib/store/types";
import { cartRequest, loadCart, readCartUpdate } from "./cart-client";
import { itemCountLabel, renderLine, renderSummary } from "./cart-render";

/**
 * Cart page (CartPageView.astro). Every change (quantity, removal) goes
 * to the server; the view is rendered solely from its response. During
 * the request the line item is locked, and an error restores the previous control state.
 */

type PageState = "loading" | "empty" | "error" | "ready";

function initPage(root: HTMLElement): void {
  const template = root.querySelector<HTMLTemplateElement>("template[data-cart-line-template='full']");
  const list = root.querySelector<HTMLElement>("[data-cart-lines]");
  const summary = root.querySelector<HTMLElement>("[data-cart-summary]");
  const notices = root.querySelector<HTMLElement>("[data-cart-notices]");
  const live = root.querySelector<HTMLElement>("[data-cart-live]");
  if (!template || !list || !summary) return;

  function setState(state: PageState): void {
    root.dataset["state"] = state;
    for (const panel of root.querySelectorAll<HTMLElement>("[data-cart-state]")) {
      panel.hidden = panel.dataset["cartState"] !== state;
    }
    if (summary) summary.hidden = state !== "ready";
  }

  function showNotices(items: readonly CartNotice[]): void {
    if (notices) notices.textContent = items.map((notice) => notice.message).join(" ");
  }

  function render(cart: CartView): void {
    if (!template || !list || !summary) return;
    if (cart.items.length === 0) {
      list.replaceChildren();
      setState("empty");
      return;
    }
    list.replaceChildren(...cart.items.map((line) => renderLine(template, line)));
    renderSummary(summary, cart);
    setState("ready");
  }

  function showError(message: string): void {
    const text = root.querySelector<HTMLElement>("[data-cart-error-message]");
    if (text) text.textContent = message;
    setState("error");
  }

  function apply(response: CartResponse): void {
    if (response.ok) {
      render(response.cart);
      showNotices(response.notices);
    } else {
      showError(response.error.message);
    }
  }

  async function mutate(line: HTMLElement, request: () => Promise<CartResponse>, success: (cart: CartView) => string): Promise<void> {
    const controls = Array.from(line.querySelectorAll<HTMLSelectElement | HTMLButtonElement>("select, button"));
    const error = line.querySelector<HTMLElement>("[data-slot='line-error']");
    controls.forEach((control) => (control.disabled = true));
    line.setAttribute("aria-busy", "true");
    if (error) error.hidden = true;

    const lineId = line.dataset["lineId"];
    const response = await request();
    if (response.ok) {
      // The list was already redrawn in the CART_UPDATED_EVENT listener — we restore focus.
      if (live) live.textContent = success(response.cart);
      restoreFocus(lineId);
      return;
    }
    line.removeAttribute("aria-busy");
    controls.forEach((control) => (control.disabled = false));
    const select = line.querySelector<HTMLSelectElement>("select[data-slot='quantity']");
    if (select) select.value = select.dataset["current"] ?? select.value;
    if (error) {
      error.textContent = response.error.message;
      error.hidden = false;
    }
  }

  /** Focus returns to the same line item; if it disappeared — to the first item or the empty-cart CTA. */
  function restoreFocus(lineId: string | undefined): void {
    if (!list) return;
    const same = Array.from(list.querySelectorAll<HTMLElement>("[data-cart-line]")).find((line) => line.dataset["lineId"] === lineId);
    const target =
      same?.querySelector<HTMLElement>("select[data-slot='quantity']") ??
      list.querySelector<HTMLElement>("select[data-slot='quantity']") ??
      root.querySelector<HTMLElement>("[data-cart-state='empty'] a");
    target?.focus();
  }

  list.addEventListener("focusin", (event) => {
    const select = event.target;
    if (select instanceof HTMLSelectElement && select.dataset["current"] === undefined) select.dataset["current"] = select.value;
  });

  list.addEventListener("change", (event) => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || select.dataset["slot"] !== "quantity") return;
    const line = select.closest<HTMLElement>("[data-cart-line]");
    const lineItemId = line?.dataset["lineId"];
    const quantity = Number(select.value);
    if (!line || !lineItemId) return;
    void mutate(
      line,
      () => cartRequest({ action: "update", lineItemId, quantity }),
      (cart) => `Quantity updated. Your bag has ${itemCountLabel(cart.itemCount)}.`,
    );
  });

  list.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>("button[data-slot='remove']");
    const line = button?.closest<HTMLElement>("[data-cart-line]");
    const lineItemId = line?.dataset["lineId"];
    if (!line || !lineItemId) return;
    const title = line.querySelector("[data-slot='title']")?.textContent ?? "Item";
    void mutate(
      line,
      () => cartRequest({ action: "remove", lineItemId }),
      (cart) => `${title} removed. Your bag has ${itemCountLabel(cart.itemCount)}.`,
    );
  });

  root.querySelector("[data-cart-retry]")?.addEventListener("click", () => {
    setState("loading");
    void loadCart({ refresh: true }).then(apply);
  });

  document.addEventListener(CART_UPDATED_EVENT, (event) => {
    const detail = readCartUpdate(event);
    if (!detail) return;
    render(detail.cart);
    showNotices(detail.notices);
  });

  void loadCart().then(apply);
}

export function initCartPage(): void {
  for (const root of document.querySelectorAll<HTMLElement>("[data-cart-page]:not([data-cart-ready])")) {
    root.dataset["cartReady"] = "";
    initPage(root);
  }
}
