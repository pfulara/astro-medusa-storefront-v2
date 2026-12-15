import type { CheckoutReviewView } from "@/lib/checkout/view";

/**
 * Order confirmation dialog (OrderConfirmDialog.astro). It only shows the data and
 * collects the decision; checking the data again and placing the order is up to
 * `checkout-page.ts`.
 */

export interface ConfirmData {
  items: { title: string; variant: string | null; quantity: number; total: string }[];
  review: CheckoutReviewView;
  payment: { id: string; label: string };
}

/**
 * What to do after the customer's “Place order” click: show changed data and ask
 * again, or close the dialog with a result.
 */
export type ConfirmStep<T> = { kind: "changed"; data: ConfirmData } | { kind: "done"; result: T };

export type ConfirmOutcome<T> = { kind: "declined" } | { kind: "cancelled" } | { kind: "done"; result: T };

function slot(root: ParentNode, name: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
}

function setText(root: ParentNode, name: string, text: string): void {
  const element = slot(root, name);
  if (element) element.textContent = text;
}

function textElement(tag: "li" | "span", text: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function fill(dialog: HTMLDialogElement, data: ConfirmData): void {
  slot(dialog, "items")?.replaceChildren(
    ...data.items.map((item) => textElement("li", `${item.quantity} × ${[item.title, item.variant].filter(Boolean).join(", ")} · ${item.total}`)),
  );
  setText(dialog, "email", data.review.details.email);
  slot(dialog, "address")?.replaceChildren(...data.review.details.addressLines.map((line) => textElement("span", line)));
  setText(dialog, "shipping", `${data.review.shippingName} · ${data.review.shippingPrice}`);
  setText(dialog, "payment", data.payment.label);
  setText(dialog, "total", data.review.summary.total);
}

/**
 * Opens the dialog and waits for the customer. `signal` — the agent gave up on the
 * request: the dialog closes unless `onConfirm` is already running.
 */
export function askForConfirmation<T>(
  dialog: HTMLDialogElement,
  data: ConfirmData,
  signal: AbortSignal,
  onConfirm: () => Promise<ConfirmStep<T>>,
): Promise<ConfirmOutcome<T>> {
  const cancel = dialog.querySelector<HTMLButtonElement>("[data-order-confirm-cancel]");
  const submit = dialog.querySelector<HTMLButtonElement>("[data-order-confirm-submit]");
  if (!cancel || !submit) throw new Error("Order confirmation dialog is invalid");
  if (signal.aborted) return Promise.resolve({ kind: "cancelled" });

  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    let busy = false;

    const setBusy = (value: boolean) => {
      busy = value;
      cancel.disabled = value;
      submit.disabled = value;
      if (value) submit.setAttribute("aria-busy", "true");
      else submit.removeAttribute("aria-busy");
    };
    const showChanged = (changed: boolean) => {
      const element = slot(dialog, "changed");
      if (element) element.hidden = !changed;
    };
    const finish = (settle: () => void) => {
      listeners.abort();
      setBusy(false);
      dialog.close();
      settle();
    };

    async function confirm(): Promise<void> {
      setBusy(true);
      try {
        const step = await onConfirm();
        if (step.kind === "done") return finish(() => resolve(step));
        if (signal.aborted) return finish(() => resolve({ kind: "cancelled" }));
        fill(dialog, step.data);
        showChanged(true);
        setBusy(false);
        cancel?.focus();
      } catch (error) {
        finish(() => reject(error));
      }
    }

    const options = { signal: listeners.signal };
    submit.addEventListener(
      "click",
      (event) => {
        // Only a real click or key press counts, not `element.click()` from a script.
        if (event.isTrusted && !busy) void confirm();
      },
      options,
    );
    cancel.addEventListener("click", () => finish(() => resolve({ kind: "declined" })), options);
    // Esc: not while the order is being placed.
    dialog.addEventListener("cancel", (event) => busy && event.preventDefault(), options);
    // The browser may close the dialog despite `preventDefault` (a repeated Esc) — then the result of `onConfirm` decides.
    // `close` arrives asynchronously: one from the previous request must not decline this one, whose dialog is open.
    dialog.addEventListener("close", () => !busy && !dialog.open && finish(() => resolve({ kind: "declined" })), options);
    signal.addEventListener("abort", () => !busy && finish(() => resolve({ kind: "cancelled" })), options);

    fill(dialog, data);
    showChanged(false);
    setBusy(false);
    dialog.showModal();
  });
}
