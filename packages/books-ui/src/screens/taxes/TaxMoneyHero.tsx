import { useId } from "react";
import { useLocation } from "react-router";
import type { IsoDate, TaxMoney, TaxMoneyDate } from "../../api/types";
import { Button } from "../../components/Button";
import { CountUp } from "../../components/CountUp";
import { Panel } from "../../components/coach/Panel";
import type { AccountantWords } from "../../format/accountant";
import { formatDate } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { aboutPerWeek, barPercent, nextPaymentDay, progressWords, weeklyWords, weeksLeft } from "./taxMoneyMath";

export interface HeroProps {
  money: TaxMoney;
  words: AccountantWords;
  today: IsoDate;
  /** Opens "Change amounts"; null while the form's data loads or on the read-only copy (the button is disabled). */
  onChange: (() => void) | null;
  /** The read-only note, shown under the button on the mirror; its id describes every disabled control. */
  readOnlyNote: { id: string; text: string } | null;
}

type Progress = NonNullable<TaxMoneyDate["progress"]>;

/** The bar and its line: set aside so far in the tax account against the next amount (ruling T13). */
function ProgressBar({ progress, amountCents }: { progress: Progress; amountCents: string }) {
  const setAside = toBigCents(progress.setAsideCents);
  const label =
    setAside > 0n
      ? `${dollars(setAside)} of ${dollars(amountCents)} set aside`
      : `None of ${dollars(amountCents)} set aside yet`;
  return (
    <div className="mb-taxmoney__progress">
      <div className="mb-taxmoney__bar" role="img" aria-label={label}>
        <span className="mb-taxmoney__fill" style={{ width: `${barPercent(progress.setAsideCents, amountCents)}%` }} />
      </div>
      <p className="mb-taxmoney__progress-text">{progressWords(progress)}</p>
    </div>
  );
}

/** "$1,250.00 over the 7 weeks left is about $179 a week.", or null when there is no such line (Review Focus 5). */
function weeklyLine(progress: Progress, today: IsoDate, due: IsoDate): string | null {
  const toGo = Number(toBigCents(progress.toGoCents));
  const perWeek = aboutPerWeek(toGo, today, due);
  return perWeek === null ? null : weeklyWords(progress.toGoCents, perWeek, weeksLeft(today, due));
}

/** The headline: the next amount (counting up on the first view), or "No amount entered". */
function Headline({ id, next }: { id: string; next: TaxMoneyDate }) {
  const { pathname } = useLocation();
  return (
    <h2 id={id} className="mb-taxmoney__figure">
      {next.amountCents ? (
        <>
          {"Estimated tax: "}
          <CountUp id="tax-money-next" cents={toBigCents(next.amountCents)} format={dollars} runKey={pathname} />
        </>
      ) : (
        "No amount entered"
      )}
    </h2>
  );
}

/** The body under the headline: where the amount came from, the bar and the weekly line, each only when it applies. */
function NextFacts({ next, words, today }: { next: TaxMoneyDate; words: AccountantWords; today: IsoDate }) {
  const amount = next.amountCents;
  // Once marked paid there is nothing left to set aside for it (ruling T24): the mark takes the bar's place.
  const progress = next.paidOn ? null : next.progress;
  const weekly = amount && progress ? weeklyLine(progress, today, next.due) : null;
  return (
    <>
      {amount && next.enteredOn ? (
        <p className="mb-taxmoney__who">{`${words.Whose} estimate, entered ${formatDate(next.enteredOn, "short")}`}</p>
      ) : null}
      {next.paidOn ? (
        <p className="mb-taxmoney__paid">
          <span className="mb-tick mb-tick--done" aria-hidden="true">
            ✓
          </span>
          <span>{`Paid ${formatDate(next.paidOn, "short")}`}</span>
        </p>
      ) : null}
      {amount && progress ? <ProgressBar progress={progress} amountCents={amount} /> : null}
      {weekly ? <Panel tone="mint">{weekly}</Panel> : null}
    </>
  );
}

/**
 * The next payment (spec §10.2): its day, the amount from the accountant and where it came from, the tax account's
 * progress toward it and the weekly arithmetic. With no next date in the year (ruling T14) it says so, with no amount.
 */
export function TaxMoneyHero({ money, words, today, onChange, readOnlyNote }: HeroProps) {
  const eyebrowId = useId();
  const headingId = useId();
  const next = money.dates.find((d) => d.next);
  const action = next && !next.amountCents ? `Add ${words.whose} amount` : "Change amounts";
  return (
    <section className="mb-taxmoney__hero" aria-labelledby={next ? `${eyebrowId} ${headingId}` : headingId}>
      {next ? (
        <>
          <p id={eyebrowId} className="mb-taxmoney__eyebrow">{`Next payment · ${nextPaymentDay(next.due)}`}</p>
          <Headline id={headingId} next={next} />
          <NextFacts next={next} words={words} today={today} />
        </>
      ) : (
        <h2 id={headingId} className="mb-taxmoney__eyebrow">{`No more payments for ${money.taxYear}`}</h2>
      )}
      <div className="mb-taxmoney__actions">
        <Button
          variant="primary"
          size="lg"
          className="mb-button--wrap"
          disabled={onChange === null}
          aria-describedby={readOnlyNote?.id}
          onClick={onChange ?? undefined}
        >
          {action}
        </Button>
      </div>
      {readOnlyNote ? (
        <p id={readOnlyNote.id} className="mb-taxmoney__note">
          {readOnlyNote.text}
        </p>
      ) : null}
    </section>
  );
}
