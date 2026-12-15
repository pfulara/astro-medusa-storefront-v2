/**
 * Shared UI component classes — a single source of variants so Button,
 * IconButton and form controls do not duplicate state definitions.
 */

/** `inverse` / `outline-inverse` — on dark surfaces and images (hero, campaigns). */
export type ButtonVariant = "primary" | "secondary" | "outline" | "text" | "inverse" | "outline-inverse";
export type ButtonSize = "sm" | "md" | "lg";

export const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap select-none " +
  "transition-[color,background-color,border-color,scale] duration-200 motion-safe:active:scale-97 " +
  "disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45";

export const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover",
  secondary: "bg-fg text-bg hover:bg-fg/85",
  outline: "border border-fg text-fg hover:bg-fg hover:text-bg",
  text: "text-fg underline-offset-4 decoration-1 hover:underline",
  inverse: "bg-on-inverse text-fg hover:bg-surface",
  "outline-inverse": "border border-on-inverse text-on-inverse hover:bg-on-inverse hover:text-fg",
};

export const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-body-sm",
  md: "h-11 px-6 text-body-sm",
  lg: "h-13 px-8 text-body",
};

/** The `text` variant has no horizontal padding — it looks like an action link. */
export const textButtonSizes: Record<ButtonSize, string> = {
  sm: "h-9 text-body-sm",
  md: "h-11 text-body-sm",
  lg: "h-13 text-body",
};

export type IconButtonVariant = "ghost" | "outline" | "solid";

export const iconButtonVariants: Record<IconButtonVariant, string> = {
  ghost: "text-fg hover:bg-surface-muted",
  outline: "border border-border-strong text-fg hover:border-fg",
  solid: "bg-fg text-bg hover:bg-fg/85",
};

export const iconButtonSizes: Record<ButtonSize, string> = {
  sm: "size-9",
  md: "size-11",
  lg: "size-13",
};

/** Shared look of text fields (Input, Textarea, Select). */
export const controlBase =
  "w-full rounded-md border border-border-strong bg-surface px-3.5 text-body text-fg " +
  "placeholder:text-fg-muted transition-colors duration-200 hover:border-fg " +
  "aria-invalid:border-danger aria-invalid:hover:border-danger " +
  "disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-muted disabled:text-fg-muted";

export const labelBase = "text-body-sm font-medium text-fg";
export const hintBase = "text-caption text-fg-muted";
export const errorBase = "flex items-start gap-1.5 text-caption font-medium text-danger";

/** Identifiers of elements describing the field (aria-describedby). */
export function fieldIds(id: string) {
  return { hint: `${id}-hint`, error: `${id}-error` };
}

export function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = fieldIds(id);
  const parts = [hint ? ids.hint : null, error ? ids.error : null].filter(
    (value): value is string => value !== null,
  );
  return parts.length > 0 ? parts.join(" ") : undefined;
}
