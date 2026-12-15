import { toolError, type ToolErrorResult } from "./result";

/**
 * While the page waits for the user's decision (order confirmation), tools
 * must not change the cart, the checkout or the page underneath the dialog.
 */
let waiting = false;

export function setAwaitingUser(value: boolean): void {
  waiting = value;
}

export function awaitingUserError(): ToolErrorResult | null {
  return waiting
    ? toolError("awaiting_user", "The order confirmation dialog is open. Wait until the user confirms or cancels it.")
    : null;
}
