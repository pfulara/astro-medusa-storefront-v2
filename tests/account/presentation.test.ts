import { describe, expect, it } from "vitest";
import { addressLines, orderStatusView, pageCount, paymentStatusLabel, returnQuantitiesLabel } from "@/lib/account/view";
import { buildCheckoutPrefill, parseCheckoutPrefill } from "@/lib/checkout/prefill";
import { collectReturns, summarizeReturns } from "@/lib/store/customer/returns";
import type { Customer, CustomerAddress, CustomerOrder, OrderLineItem } from "@/lib/store/types";

const PLN = (amount: number) => ({ amount, currencyCode: "pln" });

function line(id: string, returns = { requested: 0, received: 0, dismissed: 0 }): OrderLineItem {
  return {
    id,
    productTitle: `Shoe ${id}`,
    productHandle: null,
    variantTitle: "EU 42",
    thumbnail: null,
    quantity: 2,
    unitPrice: PLN(10000),
    total: PLN(20000),
    design: null,
    returns,
  };
}

function order(overrides: Partial<CustomerOrder> = {}): CustomerOrder {
  return {
    id: "order_1",
    displayId: "#1001",
    createdAt: "2026-11-02T10:00:00.000Z",
    status: "pending",
    fulfillmentStatus: "delivered",
    paymentStatus: "captured",
    total: PLN(20000),
    itemCount: 2,
    email: "ada@example.com",
    items: [line("a")],
    shippingAddress: null,
    shippingMethods: [],
    subtotal: PLN(20000),
    shippingTotal: PLN(0),
    taxTotal: PLN(0),
    discountTotal: PLN(0),
    ...overrides,
  };
}

describe("order statuses", () => {
  it.each([
    [{ status: "canceled", fulfillmentStatus: "delivered", paymentStatus: "captured" }, "Canceled", "danger"],
    [{ status: "pending", fulfillmentStatus: "delivered", paymentStatus: "refunded" }, "Refunded", "outline"],
    [{ status: "pending", fulfillmentStatus: "delivered", paymentStatus: "captured" }, "Delivered", "success"],
    [{ status: "pending", fulfillmentStatus: "shipped", paymentStatus: "captured" }, "Shipped", "neutral"],
    [{ status: "pending", fulfillmentStatus: "not_fulfilled", paymentStatus: "authorized" }, "Processing", "neutral"],
    [{ status: "completed", fulfillmentStatus: "unknown", paymentStatus: "captured" }, "Completed", "success"],
  ] as const)("%j → %s", (input, label, tone) => {
    expect(orderStatusView(input)).toEqual({ label, tone });
  });

  it("payment and return quantity labels", () => {
    expect(paymentStatusLabel("partially_refunded")).toBe("Partially refunded");
    expect(paymentStatusLabel("unknown")).toBe("Unknown");
    expect(returnQuantitiesLabel({ requested: 1, received: 2, dismissed: 0 })).toBe("1 requested · 2 received");
    expect(returnQuantitiesLabel({ requested: 0, received: 0, dismissed: 0 })).toBe("");
  });

  it("page count and address lines", () => {
    expect(pageCount(0, 10)).toBe(1);
    expect(pageCount(21, 10)).toBe(3);
    expect(
      addressLines(
        { firstName: "Ada", lastName: "Nowak", address1: "Prosta 1", address2: null, city: "Warszawa", postalCode: "00-950", countryCode: "pl", phone: null },
        [{ code: "pl", name: "Poland" }],
      ),
    ).toEqual(["Ada Nowak", "Prosta 1", "00-950 Warszawa", "Poland"]);
  });
});

describe("returns summary", () => {
  it("no returns and no refund → null", () => {
    expect(summarizeReturns(order())).toBeNull();
  });

  it("sums quantities of line items with return activity", () => {
    const summary = summarizeReturns(
      order({
        paymentStatus: "partially_refunded",
        items: [line("a", { requested: 1, received: 0, dismissed: 0 }), line("b"), line("c", { requested: 0, received: 2, dismissed: 1 })],
      }),
    );
    expect(summary).toMatchObject({ requested: 1, received: 2, dismissed: 1, refund: "partially_refunded" });
    expect(summary?.lines.map((entry) => entry.item.id)).toEqual(["a", "c"]);
    expect(summary?.order).not.toHaveProperty("items");
  });

  it("a refund alone (no quantities) is also return activity; order preserved", () => {
    const list = collectReturns([order({ id: "o1" }), order({ id: "o2", paymentStatus: "refunded" }), order({ id: "o3", items: [line("x", { requested: 1, received: 0, dismissed: 0 })] })]);
    expect(list.map((entry) => [entry.order.id, entry.refund])).toEqual([
      ["o2", "refunded"],
      ["o3", "none"],
    ]);
  });
});

describe("Checkout prefill", () => {
  const customer: Customer = { id: "cus_1", email: "ada@example.com", firstName: "Ada", lastName: "Nowak", phone: "+48 600 100 200" };
  const address = (id: string, isDefaultShipping: boolean, name: string | null = null): CustomerAddress => ({
    id,
    name,
    isDefaultShipping,
    firstName: "Ada",
    lastName: "Nowak",
    address1: `Street ${id}`,
    address2: null,
    city: "Warszawa",
    postalCode: "00-950",
    countryCode: "pl",
    phone: null,
  });

  it("no addresses: email, first name, last name and phone from the profile", () => {
    expect(buildCheckoutPrefill(customer, [])).toEqual({
      initial: { email: "ada@example.com", firstName: "Ada", lastName: "Nowak", address1: "", address2: "", postalCode: "", city: "", countryCode: "", phone: "+48 600 100 200" },
      addresses: [],
      selectedAddressId: null,
    });
  });

  it("the default address takes precedence over the first; labels with a name", () => {
    const prefill = buildCheckoutPrefill(customer, [address("a1", false), address("a2", true, "Work")]);
    expect(prefill.selectedAddressId).toBe("a2");
    expect(prefill.initial).toMatchObject({ email: "ada@example.com", address1: "Street a2", phone: "+48 600 100 200" });
    expect(prefill.addresses.map((entry) => entry.label)).toEqual(["Street a1, Warszawa", "Work — Street a2, Warszawa"]);
  });

  it("client-side parser: valid JSON → same data; wrong shape → null", () => {
    const prefill = buildCheckoutPrefill(customer, [address("a1", true)]);
    expect(parseCheckoutPrefill(JSON.parse(JSON.stringify(prefill)))).toEqual(prefill);
    expect(parseCheckoutPrefill({ initial: "x", addresses: [] })).toBeNull();
    expect(parseCheckoutPrefill(null)).toBeNull();
    expect(parseCheckoutPrefill({ initial: {}, addresses: [{ id: 1 }] })?.addresses).toEqual([]);
  });
});
