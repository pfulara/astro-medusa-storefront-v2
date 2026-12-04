import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import Breadcrumb from "@/components/layout/Breadcrumb.astro";
import Button from "@/components/ui/Button.astro";
import Checkbox from "@/components/ui/Checkbox.astro";
import Fieldset from "@/components/ui/Fieldset.astro";
import Icon from "@/components/ui/Icon.astro";
import IconButton from "@/components/ui/IconButton.astro";
import Input from "@/components/ui/Input.astro";
import Select from "@/components/ui/Select.astro";

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

describe("Button", () => {
  it("renders <button type=\"button\"> by default", async () => {
    const html = await container.renderToString(Button, { slots: { default: "Kup" } });
    expect(html).toMatch(/<button[^>]*type="button"/);
    expect(html).toContain("Kup");
  });

  it("with href it renders a link", async () => {
    const html = await container.renderToString(Button, { props: { href: "/cart" }, slots: { default: "Cart" } });
    expect(html).toMatch(/<a[^>]*href="\/cart"/);
    expect(html).not.toContain("<button");
  });

  it("a disabled link has no href and has aria-disabled", async () => {
    const html = await container.renderToString(Button, {
      props: { href: "/cart", disabled: true },
      slots: { default: "Cart" },
    });
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain("href=");
  });

  it("in the loading state it is disabled and announces aria-busy", async () => {
    const html = await container.renderToString(Button, { props: { loading: true }, slots: { default: "Zapis" } });
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('aria-busy="true"');
  });
});

describe("IconButton", () => {
  it("has an accessible name, and the icon is hidden from screen readers", async () => {
    const html = await container.renderToString(IconButton, { props: { label: "Open menu", icon: "menu" } });
    expect(html).toContain('aria-label="Open menu"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
});

describe("Icon", () => {
  it("with a title it is a meaningful image", async () => {
    const html = await container.renderToString(Icon, { props: { name: "check", title: "Available" } });
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Available"');
    expect(html).not.toContain("aria-hidden");
  });
});

describe("Input", () => {
  it("links the label to the field", async () => {
    const html = await container.renderToString(Input, { props: { id: "email", label: "E-mail" } });
    expect(html).toMatch(/<label[^>]*for="email"/);
    expect(html).toMatch(/<input[^>]*id="email"/);
    // Attributes (not variant classes such as `aria-invalid:border-danger`).
    expect(html).not.toMatch(/\saria-invalid=/);
    expect(html).not.toMatch(/\saria-describedby=/);
  });

  it("an error sets aria-invalid and aria-describedby (hint + error)", async () => {
    const html = await container.renderToString(Input, {
      props: { id: "zip", label: "Code", hint: "Format 00-000", error: "Invalid code" },
    });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="zip-hint zip-error"');
    expect(html).toMatch(/id="zip-hint"[^>]*>Format 00-000/);
    expect(html).toMatch(/id="zip-error"/);
    expect(html).toContain("Invalid code");
  });

  it("required marks the field and shows an asterisk hidden from screen readers", async () => {
    const html = await container.renderToString(Input, { props: { id: "n", label: "Name", required: true } });
    expect(html).toMatch(/<input[^>]*required/);
    expect(html).toMatch(/<span[^>]*aria-hidden="true"[^>]*> \*<\/span>/);
  });
});

describe("Select", () => {
  it("renders options, the placeholder and selects the value", async () => {
    const html = await container.renderToString(Select, {
      props: {
        id: "size",
        label: "Size",
        placeholder: "Select",
        value: "42",
        options: [
          { value: "41", label: "EU 41" },
          { value: "42", label: "EU 42" },
          { value: "43", label: "EU 43", disabled: true },
        ],
      },
    });
    expect(html).toMatch(/<label[^>]*for="size"/);
    expect(html).toMatch(/<option value="" disabled[^>]*>Select<\/option>/);
    expect(html).toMatch(/<option value="42" selected[^>]*>EU 42/);
    expect(html).toMatch(/<option value="43" disabled[^>]*>EU 43/);
  });
});

describe("Checkbox and Fieldset", () => {
  it("a checkbox with a description is linked via aria-describedby", async () => {
    const html = await container.renderToString(Checkbox, {
      props: { id: "nl", label: "Newsletter", description: "Once a month" },
    });
    expect(html).toMatch(/<input[^>]*type="checkbox"/);
    expect(html).toContain('aria-describedby="nl-hint"');
    expect(html).toMatch(/<label[^>]*for="nl"/);
  });

  it("a fieldset has a legend and a group error message", async () => {
    const html = await container.renderToString(Fieldset, {
      props: { id: "ship", legend: "Shipping", error: "Choose shipping" },
      slots: { default: "<span>options</span>" },
    });
    expect(html).toMatch(/<legend[^>]*>\s*Shipping/);
    expect(html).toContain('aria-describedby="ship-error"');
    expect(html).toContain("Choose shipping");
  });
});

describe("Breadcrumb", () => {
  it("marks the last item as the current page", async () => {
    const html = await container.renderToString(Breadcrumb, {
      props: { items: [{ label: "Start", href: "/" }, { label: "Kolekcje", href: "/kolekcje" }, { label: "Runner" }] },
    });
    expect(html).toMatch(/<nav[^>]*aria-label="Breadcrumb"/);
    expect(html).toMatch(/<ol/);
    expect(html).toMatch(/<a[^>]*href="\/kolekcje"/);
    expect(html).toMatch(/aria-current="page"[^>]*>Runner/);
  });
});
