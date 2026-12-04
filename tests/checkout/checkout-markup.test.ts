import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import CheckoutView from "@/components/checkout/CheckoutView.astro";

/**
 * Checkout view: accessible labeled fields, no payment fields. Mock mode:
 * no order button and an explicit demo notice. Medusa mode (stage 18):
 * payment selection and a “Place order” button, no demo notice.
 */

let html: string;
let medusaHtml: string;

beforeAll(async () => {
  const container = await AstroContainer.create();
  html = await container.renderToString(CheckoutView, { props: { placesOrders: false } });
  medusaHtml = await container.renderToString(CheckoutView, { props: { placesOrders: true } });
});

describe("CheckoutView", () => {
  it("renders the loading state (the browser fills in the data), empty and error states are hidden", () => {
    expect(html).toMatch(/data-checkout data-state="loading"/);
    expect(html).toMatch(/data-checkout-state="empty"[^>]*hidden/);
    expect(html).toMatch(/data-checkout-state="error"[^>]*hidden/);
  });

  it.each(["email", "firstName", "lastName", "countryCode", "address1", "address2", "postalCode", "city", "phone"])(
    "field %s has a label linked to the control and room for an error",
    (field) => {
      expect(html).toContain(`for="checkout-${field}"`);
      expect(html).toMatch(new RegExp(`id="checkout-${field}"[^>]*name="${field}"`));
      expect(html).toContain(`id="checkout-${field}-error"`);
    },
  );

  it("field types and autocomplete", () => {
    expect(html).toMatch(/<input[^>]*type="email"[^>]*autocomplete="email"/);
    expect(html).toMatch(/<input[^>]*type="tel"[^>]*autocomplete="shipping tel"/);
  });

  it("does not collect card data or CVV (both modes)", () => {
    for (const markup of [html, medusaHtml]) expect(markup).not.toMatch(/cc-number|cc-csc|cc-exp|name="card|cvv|cvc/i);
  });

  it("medusa: payment method selection and a “Place order” button disabled until the data is complete, without the demo block", () => {
    expect(medusaHtml).toContain('data-places-orders="true"');
    expect(medusaHtml).toMatch(/<legend[^>]*>Payment method<\/legend>/);
    expect(medusaHtml).toMatch(/<input type="radio" name="payment-method"/);
    expect(medusaHtml).toMatch(/<button[^>]*\bdisabled\b[^>]*data-place-order-submit/);
    expect(medusaHtml).not.toContain("Checkout ends here");
    expect(medusaHtml).not.toContain("Not in demo");
  });

  it("mock: there is no button or path to place an order; there is a demo notice", () => {
    expect(html).not.toMatch(/place order|pay now|buy now|complete order|confirm order|order (has been )?placed/i);
    const buttons = html.match(/<button[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain("Continue to delivery");
    expect(html).toContain("no order will be placed and no payment will be taken");
    expect(html).toContain("Checkout ends here");
  });
});
