import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import { useNeedsYou, useTaxMoney } from "../../api/hooks";
import type { IsoDate, NeedsYouItem, TaxMoney } from "../../api/types";
import { RetryButton, useLoadFailure } from "../../components/LoadFailure";
import { accountantWords } from "../../format/accountant";
import { formatDate } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { plural } from "../reconciliation/reconcileText";
import { TAX_MONEY_SETTINGS } from "./estimatedTax";
import { monthName } from "./needsYouText";

interface Line {
  key: string;
  when: string;
  what: ReactNode;
}

/** `Jan 15` in today's year, else `Jan 15, 2027`. */
const dayText = (date: IsoDate, today: IsoDate): string =>
  formatDate(date, date.slice(0, 4) === today.slice(0, 4) ? "short" : "long");

/**
 * The next estimated tax date, with the amount only when the owner entered one and what is set aside only when it is
 * more than nothing (never `$0`). Once the owner marked it paid, it says so instead (ruling T24).
 */
function taxLine(money: TaxMoney, today: IsoDate): Line | null {
  const next = money.dates.find((d) => d.next);
  if (!next) return null;
  const amount = money.tracked && next.amountCents ? next.amountCents : null;
  const setAside = amount && !money.account?.archived ? next.progress?.setAsideCents : null;
  let detail = "";
  if (money.tracked && next.paidOn) detail = ` Paid ${formatDate(next.paidOn, "short")}.`;
  else if (money.tracked && !amount) detail = " No amount entered yet.";
  else if (setAside && toBigCents(setAside) > 0n) detail = ` ${dollars(setAside)} set aside so far.`;
  return {
    key: "tax",
    when: dayText(next.due, today),
    what: (
      <>
        <Link to={TAX_MONEY_SETTINGS}>{amount ? `Estimated tax, ${dollars(amount)}` : "Estimated tax"}</Link>
        {detail}
      </>
    ),
  };
}

/** Lines from Needs you: the month to wrap up, and the year-end package's steps left. */
function needsLines(items: NeedsYouItem[], today: IsoDate, who: string): Line[] {
  const lines: Line[] = [];
  for (const item of items) {
    if (item.kind === "readyToLock") {
      const month = monthName(item.month, today);
      lines.push({ key: "wrap", when: "Now", what: <Link to="/month-end/lock">{`Wrap up ${month}`}</Link> });
    } else if (item.kind === "cpaReady") {
      lines.push({
        key: "cpa",
        when: "Year end",
        what: (
          <Link to={`/taxes/year-end?year=${item.taxYear}`}>
            {`Send to ${who}: ${plural(item.stepsLeft, "step")} left`}
          </Link>
        ),
      });
    }
  }
  return lines;
}

/**
 * Coming up (spec §6.1, §5.2): dated lines for wrapping up a month, the year-end package and the next estimated tax
 * date, each a link to where it's done. The read-only mirror reads no Needs you, so it shows the tax date only.
 */
export function ComingUp({ today, readOnly }: { today: IsoDate; readOnly: boolean }) {
  const id = useId();
  const money = useTaxMoney();
  const { who } = accountantWords(money.data?.accountantName ?? null);
  const needs = useNeedsYou(!readOnly);
  const failure = useLoadFailure([money]);
  const tax = money.data ? taxLine(money.data, today) : null;
  const lines = [...needsLines(needs.data?.items ?? [], today, who), ...(tax ? [tax] : [])];
  const loaded = money.data !== undefined && (readOnly || needs.data !== undefined);
  return (
    <section className="mb-coming" aria-labelledby={id}>
      <div className="mb-home__section-head">
        <h2 id={id} className="mb-home__heading">
          Coming up
        </h2>
        <Link to={TAX_MONEY_SETTINGS}>See tax money</Link>
      </div>
      {lines.length > 0 ? (
        <ul className="mb-coming__lines">
          {lines.map((line) => (
            <li key={line.key} className="mb-coming__line">
              <span className="mb-coming__when">{line.when}</span>
              <span className="mb-coming__what">{line.what}</span>
            </li>
          ))}
        </ul>
      ) : loaded ? (
        <p className="mb-home__note">Nothing dated is coming up.</p>
      ) : null}
      {failure ? (
        <div className="mb-coming__failed">
          <p className="mb-home__note">Couldn't load the next tax date.</p>
          <RetryButton failure={failure} />
        </div>
      ) : null}
    </section>
  );
}
