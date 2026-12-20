import type { ReactNode } from "react";
import { useAccountingFirst } from "../shell/style";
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
  // Classic leads with the accounting name and puts the plain title under it (R4).
  const swap = useAccountingFirst() && Boolean(term);
  const first = swap ? term : title;
  const under = swap ? title : term;
  return (
    <details className="mb-fold mb-lift" open={defaultOpen || undefined}>
      <summary className="mb-fold__summary">
        <span className="mb-fold__heading">
          <span className="mb-fold__title">{first}</span>
          {under ? <Term>{under}</Term> : null}
        </span>
        <span className="mb-fold__toggle" aria-hidden="true" />
      </summary>
      <div className="mb-fold__body">{children}</div>
    </details>
  );
}
