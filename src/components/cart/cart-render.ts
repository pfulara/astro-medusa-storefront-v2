import type { CartLineView, CartView } from "@/lib/cart/view";

/**
 * Filling the line item templates (`CartLineTemplate.astro`) with server data.
 * Only `textContent` and attributes — content never goes into `innerHTML`.
 */

function slot<T extends Element = HTMLElement>(root: ParentNode, name: string): T | null {
  return root.querySelector<T>(`[data-slot="${name}"]`);
}

function setText(root: ParentNode, name: string, text: string | null): void {
  const element = slot(root, name);
  if (!element) return;
  element.textContent = text ?? "";
  if (element instanceof HTMLElement) element.hidden = text === null || text === "";
}

export function itemCountLabel(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

export function renderLine(template: HTMLTemplateElement, line: CartLineView): HTMLElement {
  const fragment = template.content.cloneNode(true);
  if (!(fragment instanceof DocumentFragment)) throw new Error("Cart line template is invalid");
  const root = fragment.firstElementChild;
  if (!(root instanceof HTMLElement)) throw new Error("Cart line template needs a root element");
  root.dataset["lineId"] = line.id;

  const image = slot<HTMLImageElement>(root, "image");
  const placeholder = slot(root, "image-placeholder");
  if (image) {
    if (line.image) {
      image.src = line.image.src;
      if (line.image.srcset) image.srcset = line.image.srcset;
      image.alt = line.image.alt;
    } else {
      image.remove();
    }
  }
  if (placeholder) placeholder.hidden = line.image !== null;

  const title = slot(root, "title");
  if (title) {
    if (line.href) {
      const link = document.createElement("a");
      link.href = line.href;
      link.textContent = line.productTitle;
      link.className = "underline-offset-4 hover:underline";
      title.replaceChildren(link);
    } else {
      title.textContent = line.productTitle;
    }
  }
  setText(root, "variant", line.variantLabel);
  setText(root, "unit-price", `${line.unitPrice} each`);
  setText(root, "total", line.total);
  setText(root, "quantity-text", `Qty ${line.quantity}`);

  const quantity = slot<HTMLSelectElement>(root, "quantity");
  if (quantity) {
    const id = `qty-${line.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    quantity.id = id;
    const label = root.querySelector<HTMLLabelElement>("label[data-slot='quantity-label']");
    if (label) label.htmlFor = id;
    const max = Math.max(line.maxQuantity, line.quantity);
    quantity.replaceChildren(
      ...Array.from({ length: max }, (_, index) => {
        const option = document.createElement("option");
        option.value = String(index + 1);
        option.textContent = String(index + 1);
        return option;
      }),
    );
    quantity.value = String(line.quantity);
    quantity.setAttribute("aria-label", `Quantity of ${line.productTitle}`);
  }
  const remove = slot<HTMLButtonElement>(root, "remove");
  if (remove) remove.setAttribute("aria-label", `Remove ${line.productTitle} from your bag`);

  const design = slot(root, "design");
  if (design) {
    design.hidden = line.design === null;
    if (line.design) {
      setText(design, "design-id", line.design.designId);
      const list = slot(design, "swatches");
      if (list) {
        list.replaceChildren(
          ...line.design.swatches.map((swatch) => {
            const item = document.createElement("li");
            item.className = "flex items-center gap-1.5";
            const chip = document.createElement("span");
            chip.className = "size-3.5 shrink-0 rounded-full border border-border-strong";
            chip.style.backgroundColor = swatch.hex;
            chip.setAttribute("aria-hidden", "true");
            const text = document.createElement("span");
            text.textContent = `${swatch.label}: ${swatch.name ?? swatch.hex}`;
            item.append(chip, text);
            return item;
          }),
        );
      }
    }
  }
  return root;
}

export function renderSummary(root: ParentNode, cart: CartView): void {
  setText(root, "subtotal", cart.subtotal);
  setText(root, "total", cart.total);
  setText(root, "count", itemCountLabel(cart.itemCount));
}
