import type { ReactNode } from "react";

export interface PanelProps {
  /** `mint`: done or a reply. `amber`: needs you or blocked. `later`: the dashed "Coming later" panel. */
  tone: "mint" | "amber" | "later";
  children: ReactNode;
  /** Names the panel for assistive tech. */
  label?: string;
}

/** A tinted panel (spec §8.12). */
export function Panel({ tone, children, label }: PanelProps) {
  return (
    <section className={`mb-panel mb-panel--${tone}`} aria-label={label}>
      {children}
    </section>
  );
}
