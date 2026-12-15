import { afterEach, describe, expect, it, vi } from "vitest";
import { createStoreSources } from "@/lib/store/factory";
import { readCatalog } from "@/lib/webmcp/server/catalog";
import { readProduct } from "@/lib/webmcp/server/product";

const sources = createStoreSources({ mode: "mock" });
const catalog = (query: string) => readCatalog({ url: new URL(`http://store.test/api/catalog${query}`), locale: "en", sources });
const product = (handle: string) => readProduct({ handle, locale: "en", sources });

const down = () =>
  createStoreSources({ mode: "medusa", backendUrl: "http://127.0.0.1:9", publishableKey: "pk_secret" });

afterEach(() => vi.restoreAllMocks());

describe("readCatalog", () => {
  it("lists products with filter values and prices with regular spaces", async () => {
    const { status, body } = await catalog("");
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, count: 13, page: 1, total_pages: 2 });
    expect(JSON.stringify(body)).not.toContain(" ");
    expect(body).toHaveProperty("filters.collections", expect.arrayContaining(["new-arrivals"]));
  });

  it("applies non-canonical filters and reports unknown values", async () => {
    const { body } = await catalog("?category=RUNNING&category=boots&sort=price-asc");
    expect(body).toMatchObject({ ok: true, ignored_filters: ["category: boots"] });
    const all = await catalog("");
    if (!body.ok || !all.body.ok) throw new Error("expected success");
    expect(Number(body["count"])).toBeLessThan(Number(all.body["count"]));
  });

  it("page beyond the last one → the last page", async () => {
    expect((await catalog("?page=99")).body).toMatchObject({ ok: true, page: 2 });
  });

  it("collection scope; an unknown collection lists the available ones", async () => {
    expect((await catalog("?collection=new-arrivals")).body).toMatchObject({ ok: true });
    const missing = await catalog("?collection=nope");
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ ok: false, error: { code: "not_found", message: expect.stringContaining("new-arrivals") } });
  });

  it("backend unavailable → error, no demo data and no configuration details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const output = await readCatalog({ url: new URL("http://store.test/api/catalog"), locale: "en", sources: down() });
    expect(output.status).toBeGreaterThanOrEqual(500);
    expect(output.body.ok).toBe(false);
    expect(JSON.stringify(output.body)).not.toMatch(/127\.0\.0\.1|pk_secret/);
  });
});

describe("readProduct", () => {
  it("returns variants with ids, without the “Custom” variants", async () => {
    const { body } = await product("urban-runner");
    expect(body).toMatchObject({
      ok: true,
      product_id: "prod_urban_runner",
      price: "PLN 429.00",
      customizable: true,
      custom_design_price: "PLN 559.00",
      variants: expect.arrayContaining([expect.objectContaining({ variant_id: "variant_urban-runner_grape-teal_40", availability: "out_of_stock" })]),
    });
    expect(JSON.stringify(body)).not.toContain("variant_urban-runner_custom");
  });

  it("unknown handle → 404 with a hint", async () => {
    const output = await product("nope");
    expect(output.status).toBe(404);
    expect(output.body).toMatchObject({ ok: false, error: { code: "not_found", message: expect.stringContaining("search_products") } });
  });
});
