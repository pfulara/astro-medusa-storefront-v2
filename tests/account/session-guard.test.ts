import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAccount, markPrivate, requireCustomer, type AccountContext } from "@/lib/account/guard";
import { clearSession, CUSTOMER_COOKIE, loginPath, readSessionToken, safeNextPath, sessionMaxAge, writeSession, type CookieJar } from "@/lib/account/session";
import { StoreError } from "@/lib/store/errors";
import { createStoreSources } from "@/lib/store/factory";

const mockSources = createStoreSources({ mode: "mock" });
const medusaSources = createStoreSources({ mode: "medusa", backendUrl: "http://medusa.test", publishableKey: "pk_test" });

function jar(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const sets: { name: string; value: string; options: unknown }[] = [];
  const deletes: string[] = [];
  const cookies: CookieJar = {
    get: (name) => (values.has(name) ? { value: values.get(name) ?? "" } : undefined),
    set: (name, value, options) => {
      values.set(name, value);
      sets.push({ name, value, options });
    },
    delete: (name) => {
      values.delete(name);
      deletes.push(name);
    },
  };
  return { cookies, sets, deletes, values };
}

function context(path: string, cookies: CookieJar): AccountContext & { redirects: string[] } {
  const redirects: string[] = [];
  return {
    cookies,
    url: new URL(`http://shop.test${path}`),
    response: { headers: new Headers() },
    redirects,
    redirect: (target, status) => {
      redirects.push(target);
      return new Response(null, { status: status ?? 302, headers: { location: target } });
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("customer session (cookie)", () => {
  it("maxAge until token expiry; no exp → 1 day; expired → 0", () => {
    const now = 1_000_000_000_000;
    expect(sessionMaxAge({ token: "t", expiresAt: now + 3_600_500 }, now)).toBe(3600);
    expect(sessionMaxAge({ token: "t", expiresAt: null }, now)).toBe(86_400);
    expect(sessionMaxAge({ token: "t", expiresAt: now - 1 }, now)).toBe(0);
  });

  it("write: httpOnly, SameSite=Lax, path=/, Secure only on https", () => {
    const { cookies, sets } = jar();
    writeSession(cookies, { token: "jwt", expiresAt: null }, true);
    writeSession(cookies, { token: "jwt", expiresAt: null }, false);
    expect(sets[0]).toEqual({ name: CUSTOMER_COOKIE, value: "jwt", options: { path: "/", httpOnly: true, sameSite: "lax", secure: true, maxAge: 86_400 } });
    expect(sets[1]?.options).toMatchObject({ secure: false });
  });

  it("reading and clearing", () => {
    const { cookies, deletes } = jar({ [CUSTOMER_COOKIE]: "jwt" });
    expect(readSessionToken(cookies)).toBe("jwt");
    clearSession(cookies);
    expect(deletes).toEqual([CUSTOMER_COOKIE]);
    expect(readSessionToken(cookies)).toBeNull();
    expect(readSessionToken(jar({ [CUSTOMER_COOKIE]: "" }).cookies)).toBeNull();
  });

  it.each([
    ["/account/orders?page=2", "/account/orders?page=2"],
    ["/checkout", "/checkout"],
    [null, "/account"],
    ["", "/account"],
    ["https://evil.example", "/account"],
    ["//evil.example/path", "/account"],
    ["/\\evil.example", "/account"],
    ["javascript:alert(1)", "/account"],
    ["/account\n/x", "/account"],
  ])("next %j → %j (open redirect protection)", (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });

  it("login URL with next (omits the default /account)", () => {
    expect(loginPath("/account")).toBe("/account/login");
    expect(loginPath("/account/orders?page=2")).toBe("/account/login?next=%2Faccount%2Forders%3Fpage%3D2");
    expect(loginPath("//evil.example")).toBe("/account/login");
  });
});

describe("account page guard", () => {
  it("privacy header", () => {
    const ctx = context("/account", jar().cookies);
    markPrivate(ctx);
    expect(ctx.response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("medusa mode: session from the cookie; no cookie → login", () => {
    const signedIn = requireCustomer(context("/account", jar({ [CUSTOMER_COOKIE]: "jwt" }).cookies), medusaSources);
    expect(signedIn).toEqual({ ok: true, token: "jwt" });
    const ctx = context("/account", jar().cookies);
    expect(requireCustomer(ctx, medusaSources).ok).toBe(false);
    expect(ctx.redirects).toEqual(["/account/login"]);
  });

  it("mode without accounts (mock) → login back to the current page, even with a cookie", () => {
    const ctx = context("/account/orders?page=2", jar({ [CUSTOMER_COOKIE]: "jwt" }).cookies);
    const gate = requireCustomer(ctx, mockSources);
    expect(gate.ok).toBe(false);
    expect(ctx.redirects).toEqual(["/account/login?next=%2Faccount%2Forders%3Fpage%3D2"]);
    expect(ctx.response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("expired session → cookie cleared and login; other error → explicit error state", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { cookies, deletes } = jar({ [CUSTOMER_COOKIE]: "jwt" });
    const ctx = context("/account/returns", cookies);

    const expired = await loadAccount(ctx, "test", () => Promise.reject(new StoreError("unauthorized", "401")));
    expect(expired.status).toBe("redirect");
    expect(deletes).toEqual([CUSTOMER_COOKIE]);
    expect(ctx.redirects).toEqual(["/account/login?next=%2Faccount%2Freturns"]);

    const down = await loadAccount(ctx, "test", () => Promise.reject(new StoreError("backend_unavailable", "timeout")));
    expect(down).toEqual({ status: "error", error: { code: "backend_unavailable", message: expect.stringContaining("not responding") } });

    expect(await loadAccount(ctx, "test", async () => 42)).toEqual({ status: "ok", data: 42 });
  });
});
