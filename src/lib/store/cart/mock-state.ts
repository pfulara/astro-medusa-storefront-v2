import type { SavedSneakerDesign } from "@/lib/three/design-schema";
import type { CartNotice } from "../types";
import { isJsonObject } from "../validation";
import { isPositiveQuantity, MAX_LINE_QUANTITY } from "./limits";
import { designToMetadata, readLineDesign } from "./line-design";

/**
 * Format of the mock cart state, stored by the browser (localStorage)
 * and sent with every request to `/api/cart`.
 *
 * The state contains only identifiers, quantities and the design — no prices or
 * totals. The server treats it as untrusted input: it validates it and recomputes
 * prices and totals from the catalog on every request.
 *
 * Versioning: `v` is bumped on an incompatible format change. State in another
 * version or corrupted is rejected with a notice (`cart_reset`) instead of
 * silently guessing its meaning.
 */

export const MOCK_CART_STATE_VERSION = 1;
export const MOCK_CART_ID = "cart_mock";
/** Upper limits protecting the server from excessive input. */
export const MAX_MOCK_CART_LINES = 50;
export const MAX_MOCK_CART_TOKEN_LENGTH = 64_000;

export interface MockCartLine {
  id: string;
  variantId: string;
  quantity: number;
  design: SavedSneakerDesign | null;
}

export interface MockCartState {
  lines: MockCartLine[];
}

export interface MockCartStateReadResult {
  state: MockCartState;
  notices: CartNotice[];
}

/** Line item identifier: variant + design. The same variant with a different design is a separate line item. */
export function mockLineId(variantId: string, designId: string | null): string {
  return designId ? `line_${variantId}__${designId}` : `line_${variantId}`;
}

const RESET_NOTICE: CartNotice = {
  code: "cart_reset",
  message: "We couldn't restore your saved bag, so it has been emptied.",
};

export function emptyMockCartState(): MockCartState {
  return { lines: [] };
}

export function readMockCartState(token: string | null): MockCartStateReadResult {
  if (token === null || token === "") return { state: emptyMockCartState(), notices: [] };
  const reset = (reason: string): MockCartStateReadResult => {
    console.warn(`[cart] mock cart state discarded: ${reason}`);
    return { state: emptyMockCartState(), notices: [RESET_NOTICE] };
  };
  if (token.length > MAX_MOCK_CART_TOKEN_LENGTH) return reset("state is too large");

  let raw: unknown;
  try {
    raw = JSON.parse(token);
  } catch (error) {
    return reset(`invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
  }
  if (!isJsonObject(raw)) return reset("expected an object");
  if (raw["v"] !== MOCK_CART_STATE_VERSION) return reset(`unsupported version ${String(raw["v"])}`);
  const rawLines = raw["lines"];
  if (!Array.isArray(rawLines)) return reset("lines must be an array");
  if (rawLines.length > MAX_MOCK_CART_LINES) return reset("too many lines");

  const lines: MockCartLine[] = [];
  let dropped = 0;
  for (const rawLine of rawLines) {
    const line = readLine(rawLine);
    // The same line item twice means the state was edited by hand — keep the first one.
    if (line === null || lines.some((existing) => existing.id === line.id)) dropped += 1;
    else lines.push(line);
  }
  const notices: CartNotice[] =
    dropped > 0
      ? [{ code: "item_removed", message: "Some saved items couldn't be restored and were removed from your bag." }]
      : [];
  if (dropped > 0) console.warn(`[cart] mock cart state: ${dropped} invalid line(s) dropped`);
  return { state: { lines }, notices };
}

function readLine(raw: unknown): MockCartLine | null {
  if (!isJsonObject(raw)) return null;
  const { variantId, quantity, metadata } = raw;
  if (typeof variantId !== "string" || variantId.length === 0) return null;
  if (!isPositiveQuantity(quantity) || quantity > MAX_LINE_QUANTITY) return null;
  if (metadata !== undefined && metadata !== null && !isJsonObject(metadata)) return null;
  const { design, warning } = readLineDesign(metadata ?? null);
  if (warning) return null;
  return { id: mockLineId(variantId, design?.designId ?? null), variantId, quantity, design };
}

/** Canonical state serialization; empty cart → `null` (the browser removes the entry). */
export function serializeMockCartState(state: MockCartState): string | null {
  if (state.lines.length === 0) return null;
  return JSON.stringify({
    v: MOCK_CART_STATE_VERSION,
    lines: state.lines.map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      // Same `metadata` shape as a line item in Medusa.
      ...(line.design ? { metadata: designToMetadata(line.design) } : {}),
    })),
  });
}
