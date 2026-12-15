import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCartRequest } from "@/lib/cart/handler";
import type { CartAction, CartResponse } from "@/lib/cart/protocol";
import { createStoreSources } from "@/lib/store/factory";
import type { WebMcpTool } from "@/lib/webmcp/register";
import type { ToolResult } from "@/lib/webmcp/result";
import { createCartTools } from "@/lib/webmcp/tools/cart";
import { createCatalogTools, pagePath } from "@/lib/webmcp/tools/catalog";
import { setAwaitingUser } from "@/lib/webmcp/user-gate";
import { URBAN_40_SOLD_OUT, URBAN_41, URBAN_PRODUCT_ID } from "../cart/fixtures";

const signal = new AbortController().signal;

async function run(tools: WebMcpTool[], name: string, input: unknown = {}): Promise<ToolResult> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.execute(input, signal);
}

afterEach(() => {
  setAwaitingUser(false);
  vi.restoreAllMocks();
});

describe("catalog tools", () => {
  const setup = () => {
    const read = vi.fn(async (): Promise<ToolResult> => ({ ok: true }));
    const navigate = vi.fn();
    return { read, navigate, tools: createCatalogTools({ read, navigate }) };
  };

  it("search_products maps arguments to the catalog parameters", async () => {
    const { tools, read } = setup();
    await run(tools, "search_products", { query: "knit & co", colors: ["Black"], sizes: ["41", "42"], in_stock: true, collection: "new-arrivals", page: 2 });
    expect(read).toHaveBeenCalledWith(
      "/api/catalog?q=knit+%26+co&color=Black&size=41&size=42&availability=in-stock&page=2&collection=new-arrivals",
      signal,
    );
  });

  it("open_page builds only addresses within the store", () => {
    expect(pagePath({ page: "product", handle: "../../evil?x=1" })).toBe("/products/..%2F..%2Fevil%3Fx%3D1");
    expect(pagePath({ page: "product", handle: "urban-runner", variant_id: "v 1" })).toBe("/products/urban-runner?variant=v%201");
    expect(pagePath({ page: "catalog", filters: { categories: ["running"], collection: "best-sellers" } })).toBe("/collections/best-sellers?category=running");
    expect(pagePath({ page: "orders" })).toBe("/account/orders");
    expect(() => pagePath({ page: "https://evil.example" })).toThrow(/must be one of/);
    expect(() => pagePath({ page: "product" })).toThrow(/"handle" is required/);
    expect(() => pagePath({ page: "cart", handle: "x" })).toThrow(/apply only/);
  });

  it("open_page does not leave the page while the user decides", async () => {
    const { tools, navigate } = setup();
    setAwaitingUser(true);
    expect(await run(tools, "open_page", { page: "home" })).toMatchObject({ ok: false, error: { code: "awaiting_user" } });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("cart tools", () => {
  function setup() {
    let token: string | null = null;
    const request = vi.fn(async (action: CartAction): Promise<CartResponse> => {
      const output = await handleCartRequest({
        body: { ...action, token },
        cookieToken: null,
        sources: createStoreSources({ mode: "mock" }),
        locale: "en",
        resolveImage: async (image) => ({ src: image.url, srcset: null, alt: image.alt }),
      });
      if (output.body.ok) token = output.body.token;
      return output.body;
    });
    return { request, tools: createCartTools({ request, addToBag: (item) => request({ action: "add", ...item }) }) };
  }

  it("add → change quantity → remove, on the real cart handler", async () => {
    const { tools } = setup();
    const added = await run(tools, "add_to_cart", { product_id: URBAN_PRODUCT_ID, variant_id: URBAN_41 });
    expect(added).toMatchObject({ ok: true, item_count: 1, subtotal: "PLN 429.00", items: [{ quantity: 1, max_quantity: 8 }] });
    expect(JSON.stringify(added)).not.toContain("http");
    if (!added.ok) throw new Error("expected success");
    const [item] = added["items"] as { line_item_id: string }[];
    expect(await run(tools, "update_cart_item", { line_item_id: item?.line_item_id, quantity: 3 })).toMatchObject({ ok: true, item_count: 3 });
    expect(await run(tools, "update_cart_item", { line_item_id: item?.line_item_id, quantity: 0 })).toMatchObject({ ok: true, item_count: 0 });
    expect(await run(tools, "get_cart")).toMatchObject({ ok: true, items: [] });
  });

  it("sold out and unknown variants give errors the agent can act on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { tools } = setup();
    expect(await run(tools, "add_to_cart", { product_id: URBAN_PRODUCT_ID, variant_id: URBAN_40_SOLD_OUT })).toMatchObject({
      ok: false,
      error: { code: "insufficient_inventory" },
    });
    const unknown = await run(tools, "add_to_cart", { product_id: URBAN_PRODUCT_ID, variant_id: "nope" });
    expect(unknown).toMatchObject({ ok: false, error: { message: expect.stringContaining("get_product") } });
  });

  it("does not change the cart while the user decides", async () => {
    const { tools, request } = setup();
    setAwaitingUser(true);
    expect(await run(tools, "add_to_cart", { product_id: URBAN_PRODUCT_ID, variant_id: URBAN_41 })).toMatchObject({ ok: false });
    expect(await run(tools, "update_cart_item", { line_item_id: "x", quantity: 0 })).toMatchObject({ ok: false });
    expect(request).not.toHaveBeenCalled();
  });
});
