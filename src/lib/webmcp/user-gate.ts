import { toolError, type ToolErrorResult } from "./result";

/**
 * While the page waits for the user's decision or an order is being placed, tools
 * must not change the cart, the checkout or the page underneath the dialog.
 */
let waiting = false;

export function setAwaitingUser(value: boolean): void {
  waiting = value;
}

export function awaitingUserError(): ToolErrorResult | null {
  return waiting
    ? toolError("awaiting_user", "An order is being confirmed or placed. Wait for that result first.")
    : null;
}
