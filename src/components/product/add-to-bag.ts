import { readCustomizerChange, CUSTOMIZER_CHANGE_EVENT } from "@/lib/product/customizer-events";
import { PURCHASE_CHANGE_EVENT } from "@/lib/product/purchase-events";
import { CART_ADDED_EVENT, type CartAddedDetail } from "@/components/cart/cart-events";
import { cartRequest } from "@/components/cart/cart-client";

/**
 * “Add to bag” in the purchase panel. The button is active only for a complete,
 * available variant (state from variant-selector.ts). The design from the customizer
 * is attached when it differs from the variant's colorway — a message under
 * the button says so. The confirmation (drawer) appears only after the
 * server responds; an error is shown in the same place.
 */

interface DesignState {
  custom: boolean;
  design: unknown;
  designId: string;
}

function readDesignFromDom(productId: string): DesignState | null {
  const root = Array.from(document.querySelectorAll<HTMLElement>("[data-sneaker-customizer][data-design]")).find(
    (candidate) => candidate.dataset["productId"] === productId,
  );
  const json = root?.dataset["design"];
  if (!root || !json) return null;
  try {
    const design: unknown = JSON.parse(json);
    const designId = root.dataset["designId"];
    return designId ? { custom: root.dataset["designCustom"] === "true", design, designId } : null;
  } catch (error) {
    console.error("[cart] design state could not be read", error);
    return null;
  }
}

function initPanel(root: HTMLElement): void {
  const button = root.querySelector<HTMLButtonElement>("button[data-add-to-bag]");
  const message = root.querySelector<HTMLElement>("[data-add-to-bag-message]");
  const productId = root.dataset["productId"];
  if (!button || !message || !productId) return;

  let design: DesignState | null = readDesignFromDom(productId);
  let pending = false;
  let error: string | null = null;

  function render(): void {
    if (!button || !message) return;
    const purchasable = root.dataset["purchasable"] === "true" && root.dataset["selectedVariantId"] !== "";
    button.disabled = !purchasable || pending;
    button.setAttribute("aria-busy", pending ? "true" : "false");
    message.classList.toggle("text-danger", error !== null);
    message.classList.toggle("text-fg-muted", error === null);
    message.textContent =
      error ?? (design?.custom && purchasable ? `Your custom design (${design.designId}) will be added with this size.` : "");
  }

  document.addEventListener(PURCHASE_CHANGE_EVENT, () => {
    error = null;
    render();
  });
  document.addEventListener(CUSTOMIZER_CHANGE_EVENT, (event) => {
    const detail = readCustomizerChange(event);
    if (!detail || detail.productId !== productId) return;
    design = { custom: detail.custom, design: detail.design, designId: detail.designId };
    error = null;
    render();
  });

  button.addEventListener("click", async () => {
    const variantId = root.dataset["selectedVariantId"];
    if (!variantId || pending) return;
    pending = true;
    error = null;
    render();
    const response = await cartRequest({
      action: "add",
      productId,
      variantId,
      quantity: 1,
      design: design?.custom ? design.design : null,
    });
    pending = false;
    if (response.ok) {
      const detail: CartAddedDetail = { cart: response.cart, lineItemId: response.lineItemId, notices: response.notices };
      document.dispatchEvent(new CustomEvent(CART_ADDED_EVENT, { detail }));
    } else {
      error = response.error.message;
    }
    render();
  });

  render();
}

export function initAddToBag(): void {
  for (const root of document.querySelectorAll<HTMLElement>("[data-purchase]:not([data-add-to-bag-ready])")) {
    root.dataset["addToBagReady"] = "";
    initPanel(root);
  }
}
