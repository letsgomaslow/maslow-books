import { Link } from "react-router";
import { useTaxMoney } from "../../api/hooks";
import type { CentsString, TaxMoney, TaxMoneyDate, TaxMoneyRate } from "../../api/types";
import { RetryButton, useLoadFailure } from "../../components/LoadFailure";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { Card } from "./HomeCard";

/** Where the owner enters amounts, the rate and the tax account. */
export const TAX_MONEY_SETTINGS = "/settings#tax-money";

export const TAX_MONEY_FOOTER =
  "Maslow Books doesn't calculate tax and never moves money. Amounts come from you or your tax professional; we do " +
  "the arithmetic.";
export const NOT_TRACKED_TEXT =
  "With more than one owner, each owner keeps their own tax money, so Maslow Books doesn't track it here.";

const dollars = (cents: CentsString): string => `$${formatCents(cents)}`;
const long = (iso: string): string => formatDate(iso, "long");

/** Basis points as a percentage with no trailing zeros: 2500 → "25", 2750 → "27.5", 3333 → "33.33". */
export function percentOf(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(basisPoints % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** `Mercury Savings ••4410`, or the name alone with no last 4. */
export const accountLabel = (name: string, last4: string | null): string => (last4 ? `${name} ••${last4}` : name);

/**
 * Home's "Estimated tax dates": the year's due dates with the tax professional's amounts and, on the next date,
 * plain arithmetic against the owner's tax account. Nothing shows while loading; a failed load keeps the card with a
 * plain line and "Try again", so a due date never disappears silently.
 */
export function EstimatedTaxCard() {
  const money = useTaxMoney();
  // Kept through "Try again" (query-core clears the error while it refetches), so the card and focus stay put.
  const failure = useLoadFailure([money]);
  if (failure) {
    return (
      <Card title="Estimated tax dates" wide>
        <p className="mb-home__note">Couldn't load tax dates.</p>
        <div>
          <RetryButton failure={failure} />
        </div>
      </Card>
    );
  }
  return money.data ? <TaxMoneyCard money={money.data} /> : null;
}

function TaxMoneyCard({ money }: { money: TaxMoney }) {
  const next = money.dates.find((d) => d.next) ?? null;
  return (
    <Card title="Estimated tax dates" wide>
      <ul className="mb-home-dates">
        {money.dates.map((d) => (
          <DateRow key={d.installment} date={d} tracked={money.tracked} />
        ))}
      </ul>
      {money.tracked ? (
        next ? (
          <NextProgress money={money} next={next} />
        ) : null
      ) : (
        <p className="mb-home__note">{NOT_TRACKED_TEXT}</p>
      )}
      {money.rate ? <p className="mb-home__note">{rateText(money.rate)}</p> : null}
      {money.personalNote ? <p className="mb-home__note">{money.personalNote}</p> : null}
      {money.note ? <p className="mb-home__note">{money.note}</p> : null}
      <p className="mb-home__note">{TAX_MONEY_FOOTER}</p>
      <p className="mb-home__note">
        <a href={money.source} target="_blank" rel="noreferrer">
          Due dates from irs.gov
        </a>
      </p>
    </Card>
  );
}

function DateRow({ date: d, tracked }: { date: TaxMoneyDate; tracked: boolean }) {
  return (
    <li className={`mb-home-dates__row${d.next ? " mb-home-dates__row--next" : ""}`}>
      <span className="mb-home-dates__due">{d.next ? `Next: ${long(d.due)}` : long(d.due)}</span>
      <span className="mb-home-dates__period">({d.period})</span>
      {tracked ? (
        <span className="mb-home-dates__amount">
          {d.amountCents && d.enteredOn ? (
            `${dollars(d.amountCents)} from your tax professional (you entered it ${long(d.enteredOn)})`
          ) : (
            <Link to={TAX_MONEY_SETTINGS}>No amount entered</Link>
          )}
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
        <Link to={TAX_MONEY_SETTINGS}>Settings → Tax money</Link>.
      </p>
    );
  }
  const progress = next.progress;
  if (!account || !progress || !next.amountCents) return null;
  const when = `the ${formatDate(next.due, "short")} amount`;
  let gap = `That matches ${when}.`;
  if (BigInt(progress.toGoCents) > 0n) gap = `Moving ${dollars(progress.toGoCents)} more would match ${when}.`;
  else if (BigInt(progress.overCents) > 0n) gap = `That's ${dollars(progress.overCents)} more than ${when}.`;
  const where = accountLabel(account.name, account.last4);
  return (
    <div className="mb-home-progress">
      <p>{`${dollars(progress.setAsideCents)} put aside in ${where}, toward ${dollars(next.amountCents)}.`}</p>
      <p>{gap}</p>
      <p className="mb-home__note">You move money in your own bank; we'll notice it when it lands.</p>
      {account.dataThrough ? (
        <p className="mb-home__note">{`Using your books through ${long(account.dataThrough)}.`}</p>
      ) : null}
    </div>
  );
}

function rateText(rate: TaxMoneyRate): string {
  return (
    `Income since ${long(rate.from)}: ${dollars(rate.incomeCents)}. At the ${percentOf(rate.basisPoints)}% you ` +
    `entered from your tax professional (${long(rate.enteredOn)}), that's ${dollars(rate.shareCents)} to put aside.`
  );
}
