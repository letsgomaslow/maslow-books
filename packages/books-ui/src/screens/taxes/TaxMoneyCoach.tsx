import { useId } from "react";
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
}

/**
 * Tax money in the Coach look (spec §10.2): the next payment, the year's dated list with Mark paid, and the notes.
 * Partnerships aren't tracked (ruling T21): the set-aside section says so, and nothing shows here.
 */
export function TaxMoneyCoach({ year, today, readOnly, onChangeAmounts }: TaxMoneyCoachProps) {
  const noteId = useId();
  const money = useTaxMoney(year);
  const failure = useLoadFailure([money]);
  if (failure) return <LoadFailureAlert what="Could not load the next payment" failure={failure} />;
  // Another year loads with no placeholder: nothing from the year before shows under the new one.
  if (!money.data?.tracked || (year !== undefined && money.data.taxYear !== year)) return null;
  const words = accountantWords(money.data.accountantName);
  const note = readOnly ? { id: noteId, text: READ_ONLY_NOTE } : null;
  return (
    <>
      <TaxMoneyHero
        money={money.data}
        words={words}
        today={today}
        onChange={readOnly ? null : onChangeAmounts}
        readOnlyNote={note}
      />
      <TaxMoneyDates money={money.data} words={words} readOnlyNoteId={note?.id ?? null} />
      <Notes money={money.data} words={words} />
    </>
  );
}
