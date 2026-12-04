import { itemCountLabel, renderLine } from "@/components/cart/cart-render";
import { parseCheckoutPrefill, type CheckoutPrefill } from "@/lib/checkout/prefill";
import type { CheckoutErrorResponse, CheckoutSuccessResponse } from "@/lib/checkout/protocol";
import type { CheckoutDetailsView, CheckoutView, ShippingOptionView } from "@/lib/checkout/view";
import {
  CHECKOUT_FIELDS,
  postalCodeExample,
  readFormValues,
  validateCheckoutDetails,
  type CheckoutField,
  type CheckoutFieldErrors,
  type CheckoutFormValues,
} from "@/lib/store/checkout/details";
import type { CartNotice } from "@/lib/store/types";
import { checkoutRequest, placeOrderRequest } from "./checkout-client";

/**
 * Checkout page (CheckoutView.astro). The view is rendered solely
 * from the server response — the client does not compute amounts. Form validation uses
 * the same module as the server, so the messages are identical; the server
 * validates the data again anyway.
 *
 * Content reaches the DOM only through `textContent` and attributes.
 *
 * Medusa mode (`data-places-orders`, stage 18): the only available shipping option
 * is selected automatically, the only payment provider is checked, and
 * “Place order” sends only the provider id and goes to the confirmation.
 */

type PageState = "loading" | "empty" | "error" | "ready";
type StepId = "details" | "shipping" | "review";

function slot<T extends Element = HTMLElement>(root: ParentNode, name: string): T | null {
  return root.querySelector<T>(`[data-slot="${name}"]`);
}

function setText(root: ParentNode, name: string, text: string): void {
  const element = slot(root, name);
  if (element) element.textContent = text;
}

function fillAddress(root: ParentNode, details: CheckoutDetailsView): void {
  setText(root, "email", details.email);
  const address = slot(root, "address");
  if (!address) return;
  address.replaceChildren(
    ...details.addressLines.map((line) => {
      const span = document.createElement("span");
      span.textContent = line;
      return span;
    }),
  );
}

/** Stage 17: logged-in customer data embedded by the server (missing / invalid JSON → no pre-fill). */
function readPrefill(root: ParentNode): CheckoutPrefill | null {
  const text = root.querySelector("script[data-checkout-prefill]")?.textContent;
  if (!text) return null;
  try {
    return parseCheckoutPrefill(JSON.parse(text));
  } catch {
    return null;
  }
}

function initCheckout(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>("form[data-details-form]");
  const lineTemplate = root.querySelector<HTMLTemplateElement>("template[data-cart-line-template='compact']");
  const optionTemplate = root.querySelector<HTMLTemplateElement>("template[data-shipping-option-template]");
  const paymentTemplate = root.querySelector<HTMLTemplateElement>("template[data-payment-method-template]");
  if (!form || !lineTemplate || !optionTemplate || !paymentTemplate) return;
  // Stable references for nested functions (TypeScript does not narrow types in closures).
  const detailsForm: HTMLFormElement = form;

  const live = root.querySelector<HTMLElement>("[data-checkout-live]");
  const detailsSection = root.querySelector<HTMLElement>("[data-step='details']");
  const shippingSection = root.querySelector<HTMLElement>("[data-step='shipping']");
  const reviewSection = root.querySelector<HTMLElement>("[data-step='review']");
  if (!detailsSection || !shippingSection || !reviewSection) return;

  let view: CheckoutView | null = null;
  /** The form opened for editing despite saved data. */
  let editingDetails = false;
  /** Fields whose error should be updated live (after the first attempt / leaving the field). */
  const touched = new Set<CheckoutField>();
  const prefill = readPrefill(root);
  const placesOrders = root.dataset["placesOrders"] === "true";
  /** Selected payment provider — browser state, sent only when placing the order. */
  let selectedPayment: string | null = null;
  /** Shipping option selected automatically (the only one available) — only one attempt per option. */
  let autoShippingTried: string | null = null;
  let placingOrder = false;

  /* ---------- Page states ---------- */

  function setState(state: PageState): void {
    root.dataset["state"] = state;
    for (const panel of root.querySelectorAll<HTMLElement>("[data-checkout-state]")) {
      panel.hidden = panel.dataset["checkoutState"] !== state;
    }
  }

  function showNotices(notices: readonly CartNotice[]): void {
    const element = root.querySelector<HTMLElement>("[data-checkout-notices]");
    if (element) element.textContent = notices.map((notice) => notice.message).join(" ");
  }

  function showError(message: string): void {
    const text = root.querySelector<HTMLElement>("[data-checkout-error-message]");
    if (text) text.textContent = message;
    setState("error");
  }

  function announce(message: string): void {
    if (live) live.textContent = message;
  }

  /* ---------- Form ---------- */

  function control(field: CheckoutField): HTMLInputElement | HTMLSelectElement | null {
    const element = detailsForm.elements.namedItem(field);
    return element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element : null;
  }

  function formValues(): CheckoutFormValues {
    const data = new FormData(detailsForm);
    const raw: Record<string, unknown> = {};
    for (const field of CHECKOUT_FIELDS) raw[field] = data.get(field);
    return readFormValues(raw);
  }

  function setFieldError(field: CheckoutField, message: string | undefined): void {
    const input = control(field);
    const wrapper = detailsForm.querySelector<HTMLElement>(`[data-field="${field}"]`);
    const error = wrapper ? slot(wrapper, "error") : null;
    if (!input || !error) return;
    const hintId = input.dataset["hintId"];
    if (message) {
      setText(error, "error-message", message);
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", [hintId, error.id].filter(Boolean).join(" "));
    } else {
      error.hidden = true;
      input.removeAttribute("aria-invalid");
      if (hintId) input.setAttribute("aria-describedby", hintId);
      else input.removeAttribute("aria-describedby");
    }
  }

  function showFieldErrors(errors: CheckoutFieldErrors, fields: readonly CheckoutField[] = CHECKOUT_FIELDS): void {
    for (const field of fields) setFieldError(field, errors[field]);
  }

  function showFormAlert(message: string | null): void {
    const alert = detailsForm.querySelector<HTMLElement>("[data-form-alert]");
    if (!alert) return;
    alert.hidden = message === null;
    setText(alert, "message", message ?? "");
  }

  function countryCodes(): string[] {
    return view?.countries.map((country) => country.code) ?? [];
  }

  function validateTouched(): void {
    const result = validateCheckoutDetails(formValues(), countryCodes());
    showFieldErrors(result.ok ? {} : result.errors, [...touched]);
  }

  function updatePostalHint(): void {
    const country = control("countryCode")?.value ?? "";
    const wrapper = detailsForm.querySelector<HTMLElement>('[data-field="postalCode"]');
    const hint = wrapper ? slot(wrapper, "hint") : null;
    if (!hint) return;
    const example = country ? postalCodeExample(country) : null;
    hint.textContent = country === "" ? "Choose a country first." : example ? `Format: ${example}` : "Enter the postal code used in your country.";
  }

  function fillCountries(countries: CheckoutView["countries"]): void {
    const select = control("countryCode");
    if (!(select instanceof HTMLSelectElement)) return;
    const current = select.value;
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a country";
    select.replaceChildren(
      placeholder,
      ...countries.map((country) => {
        const option = document.createElement("option");
        option.value = country.code;
        option.textContent = country.name;
        return option;
      }),
    );
    // One country in the region → selected right away.
    select.value = countries.some((country) => country.code === current) ? current : countries.length === 1 ? (countries[0]?.code ?? "") : "";
  }

  function fillForm(values: CheckoutFormValues): void {
    for (const field of CHECKOUT_FIELDS) {
      const input = control(field);
      if (input) input.value = values[field];
    }
    updatePostalHint();
  }

  function setBusy(element: HTMLButtonElement | null, busy: boolean): void {
    if (!element) return;
    element.disabled = busy;
    if (busy) element.setAttribute("aria-busy", "true");
    else element.removeAttribute("aria-busy");
  }

  async function submitDetails(): Promise<void> {
    CHECKOUT_FIELDS.forEach((field) => touched.add(field));
    const values = formValues();
    const result = validateCheckoutDetails(values, countryCodes());
    if (!result.ok) {
      showFieldErrors(result.errors);
      const count = Object.keys(result.errors).length;
      showFormAlert(`Please check ${count === 1 ? "1 field" : `${count} fields`} below.`);
      const first = CHECKOUT_FIELDS.find((field) => result.errors[field] !== undefined);
      if (first) control(first)?.focus();
      return;
    }
    showFieldErrors({});
    showFormAlert(null);

    const submit = detailsForm.querySelector<HTMLButtonElement>("[data-details-submit]");
    setBusy(submit, true);
    const response = await checkoutRequest({ action: "update-details", details: values });
    setBusy(submit, false);
    if (!response.ok) {
      if (response.error.fieldErrors) {
        showFieldErrors(response.error.fieldErrors);
        const first = CHECKOUT_FIELDS.find((field) => response.error.fieldErrors?.[field] !== undefined);
        if (first) control(first)?.focus();
      }
      showFormAlert(response.error.message);
      return;
    }
    editingDetails = false;
    touched.clear();
    apply(response);
    announce("Details saved. Choose a delivery option.");
    root.querySelector<HTMLElement>("#checkout-step-shipping-title")?.focus();
  }

  detailsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitDetails();
  });

  detailsForm.addEventListener("focusout", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const field = CHECKOUT_FIELDS.find((name) => name === target.name);
    // An empty, previously unvisited element does not get an error just for tabbing through.
    if (field && (target.value.trim() !== "" || touched.has(field))) {
      touched.add(field);
      validateTouched();
    }
  });

  detailsForm.addEventListener("input", () => {
    if (touched.size > 0) validateTouched();
  });

  control("countryCode")?.addEventListener("change", () => {
    updatePostalHint();
    if (touched.has("postalCode")) validateTouched();
  });

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-details-edit]")) {
    button.addEventListener("click", () => {
      editingDetails = true;
      if (view?.form) fillForm(view.form);
      render();
      control("email")?.focus();
    });
  }

  detailsForm.querySelector<HTMLButtonElement>("[data-details-cancel]")?.addEventListener("click", () => {
    editingDetails = false;
    touched.clear();
    showFieldErrors({});
    showFormAlert(null);
    render();
    root.querySelector<HTMLButtonElement>("[data-details-edit]")?.focus();
  });

  /* ---------- Shipping ---------- */

  function renderOption(option: ShippingOptionView, template: HTMLTemplateElement): HTMLElement {
    const fragment = template.content.cloneNode(true);
    if (!(fragment instanceof DocumentFragment)) throw new Error("Shipping option template is invalid");
    const label = fragment.firstElementChild;
    if (!(label instanceof HTMLLabelElement)) throw new Error("Shipping option template needs a <label>");
    const input = label.querySelector("input");
    if (!input) throw new Error("Shipping option template needs an input");
    const id = `shipping-${option.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    input.id = id;
    input.value = option.id;
    input.checked = option.selected;
    input.disabled = !option.available;
    label.htmlFor = id;
    setText(label, "name", option.name);
    const description = option.available
      ? option.description
      : [option.description, "Not available for this address or the items in your bag."].filter(Boolean).join(" ");
    setText(label, "description", description ?? "");
    setText(label, "price", option.price ?? "—");
    const descriptionElement = slot(label, "description");
    if (descriptionElement) {
      descriptionElement.id = `${id}-description`;
      descriptionElement.hidden = description === null || description === "";
      input.setAttribute("aria-describedby", descriptionElement.id);
    }
    return label;
  }

  function renderShipping(current: CheckoutView, optionTemplateElement: HTMLTemplateElement): void {
    const locked = root.querySelector<HTMLElement>("[data-shipping-locked]");
    const empty = root.querySelector<HTMLElement>("[data-shipping-empty]");
    const fieldset = root.querySelector<HTMLFieldSetElement>("[data-shipping-options]");
    const list = root.querySelector<HTMLElement>("[data-shipping-list]");
    if (!locked || !empty || !fieldset || !list) return;
    const options = current.shipping.status === "ready" && !editingDetails ? current.shipping.options : null;
    locked.hidden = options !== null;
    empty.hidden = options === null || options.length > 0;
    fieldset.hidden = options === null || options.length === 0;
    fieldset.disabled = false;
    list.replaceChildren(...(options ?? []).map((option) => renderOption(option, optionTemplateElement)));
  }

  root.querySelector("[data-shipping-list]")?.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== "shipping-option") return;
    void chooseShipping(input.value);
  });

  /** `auto` — selection without user action: no focus move. */
  async function chooseShipping(optionId: string, auto = false): Promise<void> {
    const fieldset = root.querySelector<HTMLFieldSetElement>("[data-shipping-options]");
    const error = root.querySelector<HTMLElement>("[data-shipping-error]");
    if (fieldset) {
      fieldset.disabled = true;
      fieldset.setAttribute("aria-busy", "true");
    }
    if (error) error.hidden = true;
    const response = await checkoutRequest({ action: "select-shipping", optionId });
    fieldset?.removeAttribute("aria-busy");
    if (!response.ok) {
      if (fieldset) fieldset.disabled = false;
      // Restoring the previous selection from the last server state.
      if (view) render();
      if (error) {
        error.textContent = response.error.message;
        error.hidden = false;
      }
      return;
    }
    apply(response);
    const total = response.checkout.summary?.total;
    announce(total ? `Delivery updated. Your total is ${total}.` : "Delivery updated.");
    if (!auto) root.querySelector<HTMLInputElement>(`[data-shipping-list] input[value="${CSS.escape(optionId)}"]`)?.focus();
  }

  /* ---------- Payments, summary, steps ---------- */

  function renderPayments(current: CheckoutView, template: HTMLTemplateElement): void {
    const list = root.querySelector<HTMLElement>("[data-payment-list]");
    const empty = root.querySelector<HTMLElement>("[data-payment-empty]");
    if (!list) return;
    const ids = current.paymentMethods.map((method) => method.id);
    // The previous selection stays if the provider is still available; the only provider is checked by default.
    if (selectedPayment === null || !ids.includes(selectedPayment)) selectedPayment = ids.length === 1 ? (ids[0] ?? null) : null;
    list.replaceChildren(
      ...current.paymentMethods.map((method) => {
        const fragment = template.content.cloneNode(true);
        if (!(fragment instanceof DocumentFragment)) throw new Error("Payment template is invalid");
        const label = fragment.firstElementChild;
        if (!(label instanceof HTMLLabelElement)) throw new Error("Payment template needs a <label>");
        const input = label.querySelector("input");
        if (!input) throw new Error("Payment template needs an input");
        const id = `payment-${method.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
        input.id = id;
        input.value = method.id;
        input.checked = method.id === selectedPayment;
        input.setAttribute("aria-describedby", "checkout-payment-hint");
        label.htmlFor = id;
        setText(label, "label", method.label);
        setText(label, "description", method.description ?? "");
        const description = slot(label, "description");
        if (description) description.hidden = !method.description;
        return label;
      }),
    );
    if (empty) empty.hidden = current.paymentMethods.length > 0;
  }

  root.querySelector("[data-payment-list]")?.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== "payment-method") return;
    selectedPayment = input.value;
    if (view) renderPlaceOrder(view);
  });

  /* ---------- Order placement (Medusa mode only) ---------- */

  function renderPlaceOrder(current: CheckoutView): void {
    const button = root.querySelector<HTMLButtonElement>("[data-place-order-submit]");
    const hint = root.querySelector<HTMLElement>("[data-place-order-hint]");
    if (!placesOrders || !button || !hint) return;
    const missing =
      current.details === null || editingDetails
        ? "Add your contact details and delivery address to place your order."
        : current.review === null
          ? "Choose a delivery option to place your order."
          : selectedPayment === null
            ? "Choose a payment method to place your order."
            : null;
    button.disabled = missing !== null || placingOrder;
    button.textContent = current.review && missing === null ? `Place order · ${current.review.summary.total}` : "Place order";
    hint.textContent = missing ?? "By placing the order you confirm the items, delivery and total above.";
  }

  async function submitOrder(): Promise<void> {
    const button = root.querySelector<HTMLButtonElement>("[data-place-order-submit]");
    const error = root.querySelector<HTMLElement>("[data-place-order-error]");
    if (!button || selectedPayment === null || placingOrder) return;
    placingOrder = true;
    setBusy(button, true);
    if (error) error.hidden = true;
    announce("Placing your order…");
    const response = await placeOrderRequest(selectedPayment);
    if (response.ok) {
      announce(`Order ${response.order.displayId} placed.`);
      window.location.assign(response.redirect);
      return;
    }
    placingOrder = false;
    setBusy(button, false);
    if (error) {
      error.textContent = response.error.message;
      error.hidden = false;
    }
    // The cart may have changed (e.g. expired) — fresh state from the server.
    if (response.error.code === "cart_empty" || response.error.code === "checkout_incomplete") {
      apply(await checkoutRequest({ action: "load" }));
    } else if (view) {
      renderPlaceOrder(view);
    }
  }

  root.querySelector("[data-place-order-submit]")?.addEventListener("click", () => void submitOrder());

  function renderSummary(current: CheckoutView, template: HTMLTemplateElement): void {
    // Totals have their own container: cart line items also have a `total` slot.
    const totals = root.querySelector<HTMLElement>("[data-summary-totals]");
    const lines = root.querySelector<HTMLElement>("[data-summary-lines]");
    if (!totals || !lines) return;
    lines.replaceChildren(...current.cart.items.map((line) => renderLine(template, line)));
    setText(totals, "count", itemCountLabel(current.cart.itemCount));
    setText(totals, "subtotal", current.summary?.subtotal ?? "");
    setText(totals, "shipping", current.summary?.shipping ?? "Choose delivery");
    setText(totals, "total", current.summary?.total ?? "");
  }

  function renderReview(current: CheckoutView): void {
    const review = root.querySelector<HTMLElement>("[data-review]");
    const locked = root.querySelector<HTMLElement>("[data-review-locked]");
    if (!review || !locked) return;
    const data = editingDetails ? null : current.review;
    review.hidden = data === null;
    locked.hidden = data !== null;
    if (!data) return;
    fillAddress(review, data.details);
    setText(review, "shipping-name", data.shippingName);
    setText(review, "shipping-price", data.shippingPrice);
    setText(review, "total", data.summary.total);
  }

  function renderSteps(current: CheckoutView): void {
    const detailsDone = current.details !== null && !editingDetails;
    const shippingDone = detailsDone && current.review !== null;
    const active: StepId = !detailsDone ? "details" : !shippingDone ? "shipping" : "review";
    const done: Record<StepId, boolean> = { details: detailsDone, shipping: shippingDone, review: false };
    for (const indicator of root.querySelectorAll<HTMLElement>("[data-step-indicator]")) {
      const id = indicator.dataset["stepIndicator"];
      if (id !== "details" && id !== "shipping" && id !== "review") continue;
      if (id === active) indicator.setAttribute("aria-current", "step");
      else indicator.removeAttribute("aria-current");
      if (done[id]) indicator.dataset["done"] = "";
      else delete indicator.dataset["done"];
      const check = slot(indicator, "done");
      if (check) check.hidden = !done[id];
      setText(indicator, "status", done[id] ? " (completed)" : id === active ? " (current step)" : "");
    }
  }

  function render(): void {
    const current = view;
    if (!current || !optionTemplate || !paymentTemplate || !lineTemplate) return;
    const showForm = current.details === null || editingDetails;
    const editor = root.querySelector<HTMLElement>("[data-details-editor]");
    const summary = root.querySelector<HTMLElement>("[data-details-summary]");
    const edit = detailsSection?.querySelector<HTMLButtonElement>("[data-details-edit]");
    const cancel = detailsForm.querySelector<HTMLButtonElement>("[data-details-cancel]");
    if (editor) editor.hidden = !showForm;
    if (summary) summary.hidden = showForm;
    if (edit) edit.hidden = showForm;
    if (cancel) cancel.hidden = current.details === null;
    if (current.details && summary) fillAddress(summary, current.details);

    renderShipping(current, optionTemplate);
    renderPayments(current, paymentTemplate);
    renderSummary(current, lineTemplate);
    renderReview(current);
    renderPlaceOrder(current);
    renderSteps(current);
  }

  /** The only available shipping option (no choice) — selected without a click; an error shows the regular shipping message. */
  function autoSelectShipping(current: CheckoutView): void {
    if (current.shipping.status !== "ready" || editingDetails) return;
    const options = current.shipping.options;
    if (options.some((option) => option.selected)) return;
    const available = options.filter((option) => option.available);
    const only = available[0];
    if (available.length !== 1 || !only || autoShippingTried === only.id) return;
    autoShippingTried = only.id;
    void chooseShipping(only.id, true);
  }

  function apply(response: CheckoutSuccessResponse | CheckoutErrorResponse): void {
    if (!response.ok) {
      showError(response.error.message);
      return;
    }
    showNotices(response.notices);
    const next = response.checkout;
    if (next.cart.items.length === 0) {
      view = null;
      setState("empty");
      return;
    }
    const firstLoad = view === null;
    view = next;
    fillCountries(next.countries);
    // We fill the form with saved data only when it is not being edited.
    if (next.form && (firstLoad || !editingDetails)) fillForm(next.form);
    // Empty cart data + logged-in customer → fields from the account (to be checked before sending).
    else if (firstLoad && prefill) fillForm(prefill.initial);
    else if (firstLoad) updatePostalHint();
    render();
    setState("ready");
    autoSelectShipping(next);
  }

  root.querySelector<HTMLSelectElement>("select[data-saved-address]")?.addEventListener("change", (event) => {
    const select = event.currentTarget;
    if (!(select instanceof HTMLSelectElement)) return;
    const address = prefill?.addresses.find((entry) => entry.id === select.value);
    if (!address) return;
    // The email stays as the customer typed it — the address only changes the address fields.
    fillForm({ ...address.values, email: control("email")?.value ?? address.values.email });
    validateTouched();
  });

  root.querySelector("[data-checkout-retry]")?.addEventListener("click", () => {
    setState("loading");
    void checkoutRequest({ action: "load" }).then(apply);
  });

  void checkoutRequest({ action: "load" }).then(apply);
}

export function initCheckoutPage(): void {
  for (const root of document.querySelectorAll<HTMLElement>("[data-checkout]:not([data-checkout-ready])")) {
    root.dataset["checkoutReady"] = "";
    initCheckout(root);
  }
}
