export type BadgeTone = "neutral" | "positive" | "negative" | "warning" | "info" | "count";

export interface BadgeProps {
  /** Always a readable text label: status is never conveyed by colour alone. */
  children: string;
  tone?: BadgeTone;
  /** Extra context for assistive tech, e.g. "Categorization: Auto". */
  title?: string;
}

/** A non-interactive status label: a tone dot plus text. */
export function Badge({ children, tone = "neutral", title }: BadgeProps) {
  return (
    <span className={`mb-badge mb-badge--${tone}`} title={title} data-taxonomy-label="">
      {tone === "count" ? null : <span className="mb-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
