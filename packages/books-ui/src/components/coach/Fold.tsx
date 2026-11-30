import type { ReactNode } from "react";
import { Term } from "./Term";

export interface FoldProps {
  title: string;
  /** The accounting name under the title. */
  term?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

/** A closed-by-default card built on `<details>` (spec §8.17). */
export function Fold({ title, term, children, defaultOpen = false }: FoldProps) {
  return (
    <details className="mb-fold mb-lift" open={defaultOpen || undefined}>
      <summary className="mb-fold__summary">
        <span className="mb-fold__heading">
          <span className="mb-fold__title">{title}</span>
          {term ? <Term>{term}</Term> : null}
        </span>
        <span className="mb-fold__toggle" aria-hidden="true" />
      </summary>
      <div className="mb-fold__body">{children}</div>
    </details>
  );
}
