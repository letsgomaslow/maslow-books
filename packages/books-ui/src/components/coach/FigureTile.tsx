import type { ReactNode } from "react";
import { useAccountingFirst } from "../shell/style";
import { Term } from "./Term";

export interface FigureTileProps {
  /** The plain-words label; it comes first. */
  label: string;
  /** The figure; a node so a `CountUp` can go in. */
  value: ReactNode;
  /** The accounting name, shown under the figure. */
  term?: string;
  /** The mint "Kept" variant. */
  kept?: boolean;
  /** A glossary `?` beside the label. */
  help?: ReactNode;
  /** One short line under it, e.g. the change against the period before. */
  note?: string;
  /** A small chart under it all, e.g. `MiniBars`. */
  chart?: ReactNode;
}

/** A label, a figure and the accounting name (spec §8.3), then an optional change line and chart. */
export function FigureTile({ label, value, term, kept = false, help, note, chart }: FigureTileProps) {
  // Classic leads with the accounting name and puts the plain label under the figure (R4).
  const swap = useAccountingFirst() && Boolean(term);
  const first = swap ? term : label;
  const under = swap ? label : term;
  return (
    <div className={kept ? "mb-figure mb-figure--kept" : "mb-figure"}>
      <div className="mb-figure__label">
        {first}
        {help}
      </div>
      <div className="mb-figure__value">{value}</div>
      {under ? <Term>{under}</Term> : null}
      {note ? <div className="mb-figure__note">{note}</div> : null}
      {chart}
    </div>
  );
}
