import { Link } from "react-router";
import { useTaxMoney } from "../../api/hooks";
import type { IsoDate, TaxMoney, TaxMoneyDate } from "../../api/types";
import { RetryButton, useLoadFailure } from "../../components/LoadFailure";
import { type AccountantWords, accountantWords, personalTaxNote } from "../../format/accountant";
import { formatDate } from "../../format/date";
import { ARITHMETIC_ONLY } from "../taxes/TaxMoneyCoach";
import { progressLines, rateText, taxDateNote } from "./classicHomeText";
import { NOT_TRACKED_TEXT, TAX_MONEY_SETTINGS } from "./estimatedTax";
import { Card } from "./HomeCard";

const TITLE = "Estimated tax dates";

/**
 * Classic Home's "Estimated tax dates" (D3, F4), the 2026-11-27 card over today's tax money: the year's due dates
 * with the amounts entered (or paid), the next one marked in words and weight, the plain arithmetic against the tax
 * account, then the notes. Nothing shows while loading; a failed load keeps the card with a line and "Try again", so a
 * due date never disappears silently. Amounts are entered on Tax money.
 */
export function ClassicTaxDates({ today }: { today: IsoDate }) {
  const money = useTaxMoney();
  const failure = useLoadFailure([money]);
  if (failure) {
    return (
      <Card title={TITLE} wide>
        <p className="mb-home__note">Couldn't load tax dates.</p>
        <div>
          <RetryButton failure={failure} />
        </div>
      </Card>
    );
  }
  return money.data ? <TaxDatesCard money={money.data} today={today} /> : null;
}

function TaxDatesCard({ money, today }: { money: TaxMoney; today: IsoDate }) {
  const words = accountantWords(money.accountantName);
  const next = money.dates.find((d) => d.next) ?? null;
  return (
    <Card title={TITLE} wide>
      <ul className="mb-home-dates">
        {money.dates.map((d) => (
          <DateRow key={d.installment} date={d} tracked={money.tracked} words={words} today={today} />
        ))}
      </ul>
      {!money.tracked ? <p className="mb-home__note">{NOT_TRACKED_TEXT}</p> : null}
      {money.tracked && next ? <NextProgress money={money} next={next} /> : null}
      {money.tracked && money.rate ? <p className="mb-home__note">{rateText(money.rate, words)}</p> : null}
      {money.personalNote ? <p className="mb-home__note">{personalTaxNote(words)}</p> : null}
      {money.note ? <p className="mb-home__note">{money.note}</p> : null}
      <p className="mb-home__note">{ARITHMETIC_ONLY}</p>
      <p className="mb-home__note">
        <a href={money.source} target="_blank" rel="noreferrer">
          Due dates from irs.gov
        </a>
      </p>
    </Card>
  );
}

function DateRow(props: { date: TaxMoneyDate; tracked: boolean; words: AccountantWords; today: IsoDate }) {
  const { date: d, tracked, words, today } = props;
  const note = tracked ? taxDateNote(d, words, today) : null;
  const due = formatDate(d.due, "long");
  return (
    <li className={`mb-home-dates__row${d.next ? " mb-home-dates__row--next" : ""}`}>
      <span className="mb-home-dates__due">{d.next ? `Next: ${due}` : due}</span>
      <span className="mb-home-dates__period">({d.period})</span>
      {note ? (
        <span className="mb-home-dates__amount">
          {note.kind === "none" ? <Link to={TAX_MONEY_SETTINGS}>{note.text}</Link> : note.text}
        </span>
      ) : null}
    </li>
  );
}

/** The next date against the tax account: progress, or why there is none (an archived account). */
function NextProgress({ money, next }: { money: TaxMoney; next: TaxMoneyDate }) {
  const account = money.account;
  if (account?.archived) {
    return (
      <p className="mb-home__note">
        {`Your tax account, ${account.name}, is archived. Choose another in `}
        <Link to={TAX_MONEY_SETTINGS}>Tax money</Link>.
      </p>
    );
  }
  const lines = progressLines(money, next);
  if (!lines || !account) return null;
  return (
    <div className="mb-home-progress">
      <p>{lines[0]}</p>
      <p>{lines[1]}</p>
      <p className="mb-home__note">You move money in your own bank; we'll notice it when it lands.</p>
      {account.dataThrough ? (
        <p className="mb-home__note">{`Using your books through ${formatDate(account.dataThrough, "long")}.`}</p>
      ) : null}
    </div>
  );
}
