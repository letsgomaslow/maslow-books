import type { ReactNode } from "react";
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
  return (
    <div className={kept ? "mb-figure mb-figure--kept" : "mb-figure"}>
      <div className="mb-figure__label">
        {label}
        {help}
      </div>
      <div className="mb-figure__value">{value}</div>
      {term ? <Term>{term}</Term> : null}
      {note ? <div className="mb-figure__note">{note}</div> : null}
      {chart}
    </div>
  );
}
