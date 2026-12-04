import type { CustomerSession } from "@/lib/store/types";

/**
 * Customer session (stage 17) = source token (Medusa JWT) in an httpOnly cookie.
 * Stateless — no session store on the storefront side, so it works with
 * multiple instances. The token never reaches HTML, client scripts or logs.
 * Medusa verifies the token signature and validity on every request.
 */

export const CUSTOMER_COOKIE = "forme_customer";

/** The part of `AstroCookies` used by the account — a narrow interface, testable without a server. */
export interface CookieJar {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    options: { path: string; httpOnly: boolean; sameSite: "lax"; secure: boolean; maxAge: number },
  ): void;
  delete(name: string, options: { path: string }): void;
}

/** Cookie lifetime when the token has no `exp` (Medusa's default `jwtExpiresIn` = 1 day). */
const DEFAULT_MAX_AGE_SECONDS = 60 * 60 * 24;

/** Cookie `maxAge` in seconds: until the token expires; `0` — the token has already expired. */
export function sessionMaxAge(session: CustomerSession, now = Date.now()): number {
  if (session.expiresAt === null) return DEFAULT_MAX_AGE_SECONDS;
  return Math.max(0, Math.floor((session.expiresAt - now) / 1000));
}

export function readSessionToken(cookies: CookieJar): string | null {
  const value = cookies.get(CUSTOMER_COOKIE)?.value ?? "";
  return value.length > 0 ? value : null;
}

export function writeSession(cookies: CookieJar, session: CustomerSession, secure: boolean): void {
  cookies.set(CUSTOMER_COOKIE, session.token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: sessionMaxAge(session),
  });
}

export function clearSession(cookies: CookieJar): void {
  cookies.delete(CUSTOMER_COOKIE, { path: "/" });
}

/**
 * Redirect target after login. Only a path within the store (`/…`, without
 * `//` and `\`), otherwise `/account` — protection against open redirect.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/account";
  if (/[\u0000-\u001f]/.test(value)) return "/account";
  return value;
}

export function loginPath(next?: string): string {
  const target = next ? safeNextPath(next) : "/account";
  return target === "/account" ? "/account/login" : `/account/login?next=${encodeURIComponent(target)}`;
}
