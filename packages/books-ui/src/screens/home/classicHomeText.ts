import type { Dashboard, IsoDate, TaxMoney, TaxMoneyDate, TaxMoneyRate } from "../../api/types";
import type { AccountantWords } from "../../format/accountant";
import { dayInYear, formatDate } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { accountLabel, percentOf } from "./estimatedTax";

/**
 * Classic Home's words (D3, F4): the 2026-11-27 dashboard's lines, brought up to today's tax money (paid dates, the
 * accountant's name). Pure, so the screen only lays them out.
 */

const long = (iso: IsoDate): string => formatDate(iso, "long");

/** Cash coverage: months of cash at the period's burn, or "Not burning" when cash isn't going down. */
export function coverageText(months: number | null): string {
  if (months === null) return "Not burning";
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/** Net margin and expense ratio: a percentage, or "No revenue" when there was nothing to divide by. */
export const marginText = (pct: number | null): string => (pct === null ? "No revenue" : `${pct}%`);

/** The header's meta: `Nov 1, 2026 – Nov 30, 2026, compared with Oct 1, 2026 – Oct 31, 2026`. */
export function dashboardMeta(data: Pick<Dashboard, "period" | "prior">): string {
  const { period, prior } = data;
  return `${long(period.from)} – ${long(period.to)}, compared with ${long(prior.from)} – ${long(prior.to)}`;
}

/** What a due date's row says under it: paid, the entered amount, or none (shown as a link to enter one). */
export interface TaxDateNote {
  kind: "paid" | "amount" | "none";
  text: string;
}

export function taxDateNote(d: TaxMoneyDate, words: AccountantWords, today: IsoDate): TaxDateNote {
  const amount = d.amountCents ? dollars(d.amountCents) : null;
  if (d.paidOn) {
    const day = dayInYear(d.paidOn, today);
    return { kind: "paid", text: amount ? `${amount}, paid ${day}` : `Paid ${day}` };
  }
  if (amount && d.enteredOn) {
    return { kind: "amount", text: `${amount} from ${words.who} (you entered it ${long(d.enteredOn)})` };
  }
  return { kind: "none", text: "No amount entered" };
}

/**
 * The next date against the tax account: what is put aside toward its amount, then the gap. Null without an account,
 * an amount or the engine's progress (an archived account is the screen's own line).
 */
export function progressLines(money: TaxMoney, next: TaxMoneyDate): [string, string] | null {
  const { account } = money;
  const progress = next.progress;
  if (!account || !progress || !next.amountCents) return null;
  const when = `the ${formatDate(next.due, "short")} amount`;
  let gap = `That matches ${when}.`;
  if (toBigCents(progress.toGoCents) > 0n) gap = `Moving ${dollars(progress.toGoCents)} more would match ${when}.`;
  else if (toBigCents(progress.overCents) > 0n) gap = `That's ${dollars(progress.overCents)} more than ${when}.`;
  const where = accountLabel(account.name, account.last4);
  return [`${dollars(progress.setAsideCents)} put aside in ${where}, toward ${dollars(next.amountCents)}.`, gap];
}

/** The rate's plain arithmetic: income since a date, times the rate the owner entered. */
export function rateText(rate: TaxMoneyRate, words: AccountantWords): string {
  return (
    `Income since ${long(rate.from)}: ${dollars(rate.incomeCents)}. At the ${percentOf(rate.basisPoints)}% you ` +
    `entered from ${words.who} (${long(rate.enteredOn)}), that's ${dollars(rate.shareCents)} to put aside.`
  );
}
