import type { StoreSources } from "@/lib/store/contracts";
import { getStoreSources } from "@/lib/store/factory";
import { getStoreErrorMessage, toStoreError, type StoreErrorCode } from "@/lib/store/errors";
import { clearSession, loginPath, readSessionToken, type CookieJar } from "./session";

/**
 * Shared rules for `/account/*` pages (stage 17): session requirement, privacy
 * headers and expired-session handling. Pages use this instead of
 * duplicating the conditions.
 */

/** Minimal Astro page / endpoint context (testable without a server). */
export interface AccountContext {
  cookies: CookieJar;
  url: URL;
  response: { headers: Headers };
  redirect(path: string, status?: 301 | 302 | 303 | 307 | 308): Response;
}

/** Account data is private: no browser or intermediary cache. */
export function markPrivate(context: Pick<AccountContext, "response">): void {
  context.response.headers.set("cache-control", "private, no-store");
}

export type AccountGate = { ok: true; token: string } | { ok: false; response: Response };

/** The page requires a logged-in customer; a mode without accounts (mock) or no session → login. */
export function requireCustomer(context: AccountContext, sources: StoreSources = getStoreSources()): AccountGate {
  markPrivate(context);
  const token = sources.customer.available ? readSessionToken(context.cookies) : null;
  if (token === null) {
    return { ok: false, response: context.redirect(loginPath(`${context.url.pathname}${context.url.search}`), 303) };
  }
  return { ok: true, token };
}

export type AccountLoad<T> =
  | { status: "ok"; data: T }
  | { status: "error"; error: { code: StoreErrorCode; message: string } }
  | { status: "redirect"; response: Response };

/**
 * Account operation with error handling: expired / invalid session → clear
 * the cookie and go to login (back to the current page); any other error → an explicit
 * error state (no fallback to mocks). Technical details only in the log.
 */
export async function loadAccount<T>(context: AccountContext, label: string, operation: () => Promise<T>): Promise<AccountLoad<T>> {
  try {
    return { status: "ok", data: await operation() };
  } catch (error) {
    const storeError = toStoreError(error);
    if (storeError.code === "unauthorized") {
      clearSession(context.cookies);
      return { status: "redirect", response: context.redirect(loginPath(`${context.url.pathname}${context.url.search}`), 303) };
    }
    console.error(`[account] ${label} failed (${storeError.code}): ${storeError.message}`);
    return { status: "error", error: { code: storeError.code, message: getStoreErrorMessage(storeError.code) } };
  }
}
