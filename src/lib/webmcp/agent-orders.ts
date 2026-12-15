import { WEBMCP_PLACE_ORDER } from "astro:env/server";

/**
 * May an agent place an order without the confirmation dialog? Off unless the
 * variable is exactly `true`, so a typo keeps the customer's confirmation.
 */
export function parseAgentOrders(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}

export function agentOrdersEnabled(): boolean {
  return parseAgentOrders(WEBMCP_PLACE_ORDER);
}
