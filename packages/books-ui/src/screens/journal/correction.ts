import type { JournalRow } from "../../api/types";

/** What marks an entry as a prior-period correction, on a journal row or an entry detail. */
export type CorrectionFlags = Pick<JournalRow, "priorPeriodCorrection" | "creationSource"> & {
  correctsEntryId?: string | null;
};

/** A prior-period correction: flagged so, posted as one, or pointing at the entry it corrects. */
export const isCorrection = (e: CorrectionFlags): boolean =>
  e.priorPeriodCorrection || (e.correctsEntryId ?? null) !== null || e.creationSource === "correction";
