import { type ReactNode, useId } from "react";
import { useTaxMoney } from "../../api/hooks";
import type { IsoDate, TaxMoney } from "../../api/types";
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { type AccountantWords, accountantWords, personalTaxNote } from "../../format/accountant";
import { TaxMoneyDates } from "./TaxMoneyDates";
import { TaxMoneyHero } from "./TaxMoneyHero";

/** The standing line under the dates (spec §10.2). */
export const ARITHMETIC_ONLY = "Maslow does the arithmetic. It doesn't work out your tax, and it never moves money.";
/** The existing read-only note (Review Focus 2). */
export const READ_ONLY_NOTE = "This is a read-only copy, so tax money can't be changed here.";

/** The 1040-ES note (owners only: a corporation's dates are its own), then the standing line. */
function Notes({ money, words }: { money: TaxMoney; words: AccountantWords }) {
  return (
    <div className="mb-taxmoney__notes">
      {money.personalNote ? <p className="mb-taxmoney__note">{personalTaxNote(words)}</p> : null}
      <p className="mb-taxmoney__note">{ARITHMETIC_ONLY}</p>
    </div>
  );
}

export interface TaxMoneyCoachProps {
  year: number | undefined;
  today: IsoDate;
  readOnly: boolean;
  /** Opens "Change amounts"; null until the form's data has loaded. */
  onChangeAmounts: (() => void) | null;
  /** The set-aside plan: after the dates, before the notes, so the standing line closes the page. Always shown. */
  plan: ReactNode;
}

/**
 * Tax money in the Coach look (spec §10.2): the next payment, the year's dated list with Mark paid, the set-aside plan
 * and the notes. Partnerships aren't tracked (ruling T21): the plan says so, and nothing else shows.
 */
export function TaxMoneyCoach({ year, today, readOnly, onChangeAmounts, plan }: TaxMoneyCoachProps) {
  const noteId = useId();
  const money = useTaxMoney(year);
  const failure = useLoadFailure([money]);
  // Another year loads with no placeholder: nothing from the year before shows under the new one.
  const shown =
    !failure && money.data?.tracked && (year === undefined || money.data.taxYear === year) ? money.data : null;
  const words = accountantWords(shown?.accountantName ?? null);
  const note = readOnly ? { id: noteId, text: READ_ONLY_NOTE } : null;
  // Every part keeps its place whatever loads, so the plan is never remounted (and never loses its state).
  return (
    <>
      {failure ? <LoadFailureAlert what="Could not load the next payment" failure={failure} /> : null}
      {shown ? (
        <TaxMoneyHero
          money={shown}
          words={words}
          today={today}
          onChange={readOnly ? null : onChangeAmounts}
          readOnlyNote={note}
        />
      ) : null}
      {shown ? <TaxMoneyDates money={shown} words={words} today={today} readOnlyNoteId={note?.id ?? null} /> : null}
      {plan}
      {shown ? <Notes money={shown} words={words} /> : null}
    </>
  );
}
