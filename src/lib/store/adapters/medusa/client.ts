import { StoreError } from "../../errors";
import { isJsonObject } from "../../validation";

/**
 * Minimal HTTP client for the Medusa Store API v2 (`fetch`, no additional
 * dependency). Called only on the Astro server side — the publishable key
 * never reaches the browser.
 *
 * Every error is explicit (`StoreError`): network / timeout → `backend_unavailable`,
 * a 4xx/5xx response → a code depending on the status. The adapter never switches to
 * mock data. The log gets the method, path and status — no headers or body.
 */

export interface MedusaClientConfig {
  backendUrl: string;
  publishableKey: string;
  /** For tests (Store API-shaped responses without a running backend). */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type MedusaMethod = "GET" | "POST" | "DELETE";

export interface MedusaRequestOptions {
  /**
   * Customer token (JWT from `/auth/customer/emailpass`) — the `Authorization: Bearer` header.
   * Stage 17: only customer account routes and cart assignment. Never reaches the logs.
   */
  bearer?: string;
}

export interface MedusaClient {
  request(method: MedusaMethod, path: string, body?: Record<string, unknown>, options?: MedusaRequestOptions): Promise<unknown>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** Path without customer data (cart / line item IDs are not personal data). */
function describe(method: MedusaMethod, path: string): string {
  return `${method} ${path.split("?")[0] ?? path}`;
}

/**
 * 401 means “no / invalid customer session” only for account requests (with the customer
 * token or `/auth/*` login). Without them a 401 is a configuration error (e.g.
 * an invalid publishable key) — `backend_error`, not a login prompt.
 */
function errorForStatus(status: number, operation: string, customerRequest: boolean): StoreError {
  if (status === 401 && customerRequest) return new StoreError("unauthorized", `Medusa ${operation} → 401`);
  if (status === 404) return new StoreError("not_found", `Medusa ${operation} → 404`);
  if (status === 400 || status === 409 || status === 422) {
    return new StoreError("cart_rejected", `Medusa ${operation} → ${status}`);
  }
  return new StoreError("backend_error", `Medusa ${operation} → ${status}`);
}

export function createMedusaClient(config: MedusaClientConfig): MedusaClient {
  const fetchImpl = config.fetch ?? fetch;
  const baseUrl = config.backendUrl.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async request(method, path, body, options) {
      const operation = describe(method, path);
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers: {
            accept: "application/json",
            "x-publishable-api-key": config.publishableKey,
            ...(options?.bearer ? { authorization: `Bearer ${options.bearer}` } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new StoreError("backend_unavailable", `Medusa ${operation} failed: ${error instanceof Error ? error.name : "network error"}`, {
          cause: error,
        });
      }

      if (!response.ok) {
        // The Medusa error type (e.g. "not_allowed") helps diagnosis; the message may contain input data, so we omit it.
        let type = "";
        try {
          const payload: unknown = await response.json();
          if (isJsonObject(payload) && typeof payload["type"] === "string") type = ` (${payload["type"]})`;
        } catch {
          // The error body is not JSON — the status is enough for classification.
        }
        const error = errorForStatus(response.status, operation, Boolean(options?.bearer) || path.startsWith("/auth/"));
        // An account 401 is a normal state (wrong password, expired session) — not a server error.
        if (error.code === "unauthorized") console.warn(`[store] ${error.message}${type}`);
        else console.error(`[store] ${error.message}${type}`);
        throw error;
      }

      try {
        return await response.json();
      } catch (error) {
        throw new StoreError("invalid_data", `Medusa ${operation}: response is not valid JSON`, { cause: error });
      }
    },
  };
}
