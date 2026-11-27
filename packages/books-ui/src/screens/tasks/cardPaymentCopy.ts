import type { CardAccount, CardCounterpart, CardPaidPreview, CardPaidResult, CardPaymentRow } from "../../api/types";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";

/** Mercury's kinds that are acronyms, written as such. */
const ACRONYMS: Record<string, string> = { ach: "ACH" };

/** `creditCardPayment` → `Credit card payment`; `ach` → `ACH`. */
const humanize = (key: string): string => {
  const acronym = ACRONYMS[key];
  if (acronym) return acronym;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Mercury's fields for a row: kind · category · card ••1234; null when Mercury gave none. */
export function mercuryFields(r: CardPaymentRow): string | null {
  const parts = [
    r.methodKind ? humanize(r.methodKind) : null,
    r.mercuryCategory,
    r.cardLast4 ? `card ••${r.cardLast4}` : null,
  ].filter((p): p is string => p !== null && p !== "");
  return parts.length > 0 ? parts.join(" · ") : null;
}

export const cardLabel = (c: { name: string; last4: string | null }): string =>
  c.last4 ? `${c.name} ••${c.last4}` : c.name;

/** What left the bank account, as a positive figure (the books' amount is negative for money out). */
export const paidCents = (r: CardPaymentRow): bigint => -toBigCents(r.amountCents);

export const totalPaid = (rows: CardPaymentRow[]): bigint => rows.reduce((sum, r) => sum + paidCents(r), 0n);

export interface PayeeGroup {
  key: string;
  /** Who was paid: the first row's counterparty, else its description. */
  name: string;
  rows: CardPaymentRow[];
}

/** Rows by payee, the largest group first (ties: the oldest first), each group's rows oldest first as listed. */
export function groupRows(rows: CardPaymentRow[]): PayeeGroup[] {
  const groups = new Map<string, PayeeGroup>();
  for (const r of rows) {
    const g = groups.get(r.payeeGroup);
    if (g) g.rows.push(r);
    else groups.set(r.payeeGroup, { key: r.payeeGroup, name: r.counterparty ?? r.description, rows: [r] });
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
}

/** A row as the confirm dialog and the row's button name it: `Aug 1, 2025, 300.00`. */
export const rowName = (r: CardPaymentRow): string => `${formatDate(r.date, "long")}, ${formatCents(paidCents(r))}`;

/** What the dialog is recording: one payment's facts, or how many and their total. */
export function selectionLine(rows: CardPaymentRow[]): string {
  const [only] = rows;
  if (rows.length === 1 && only) {
    const who = only.counterparty ?? only.description;
    return `${who}, ${rowName(only)}, from ${only.sourceAccountName}.`;
  }
  return `${rows.length} payments, ${formatCents(totalPaid(rows))} in all`;
}

/** A row's state as text: where a done row's payment went, or whether its month is locked. */
export function statusText(r: CardPaymentRow): string {
  if (r.status === "dismissed") return "Dismissed";
  if (r.status === "resolved") {
    if (r.paidCard && r.movedTo) return `Paid ${r.paidCard.name} → ${r.movedTo.name}`;
    return "Done";
  }
  return r.locked ? "Locked month" : "Open month";
}

interface PlanGroup {
  plan: CardPaidPreview;
  count: number;
  total: bigint;
  /** Liability totals by ledger name, in first-seen order. */
  liabilities: Map<string, bigint>;
}

/** Plans with the same action, target (and, for a correction, date) read as one line. */
function groupPlans(plans: CardPaidPreview[]): PlanGroup[] {
  const groups = new Map<string, PlanGroup>();
  for (const p of plans) {
    const key = `${p.action}|${p.targetLedger.id}|${p.action === "correct" ? p.date : ""}`;
    const g = groups.get(key) ?? { plan: p, count: 0, total: 0n, liabilities: new Map<string, bigint>() };
    g.count += 1;
    for (const l of p.liabilityLines) {
      const cents = toBigCents(l.amountCents);
      g.total += cents;
      g.liabilities.set(l.ledgerName, (g.liabilities.get(l.ledgerName) ?? 0n) + cents);
    }
    groups.set(key, g);
  }
  return [...groups.values()];
}

function planLine(g: PlanGroup): string {
  const target = g.plan.targetLedger.name;
  const moved = [...g.liabilities].map(([name, cents]) => `${name} ${formatCents(cents)}`).join(" / ");
  const date = formatDate(g.plan.date, "long");
  if (g.plan.action === "correct") {
    const lead = g.count === 1 ? "Adds a fix in a later month" : `${g.count} fixes in a later month`;
    return `${lead}, dated ${date}: ${target} ${formatCents(g.total)} / ${moved}`;
  }
  if (g.plan.action === "recategorize") {
    if (g.count === 1) return `Moves to ${target}: ${moved} becomes ${target} ${formatCents(g.total)}, dated ${date}`;
    return `Moves ${g.count} payments to ${target}: ${moved} becomes ${target} ${formatCents(g.total)}, each on its own date`;
  }
  return g.count === 1
    ? `Already on ${target}; marks it done`
    : `${g.count} payments already on ${target}; marks them done`;
}

/** The confirm dialog's text: one line per action and target (and correction date), with totals. */
export const describePlans = (plans: CardPaidPreview[]): string[] => groupPlans(plans).map(planLine);

/** One task's own line, for the per-payment list of a group action. */
export const describePlan = (plan: CardPaidPreview): string => describePlans([plan])[0] ?? "";

/** The toast after recording. */
export function recordedText(result: CardPaidResult, cardName: string): string {
  const n = result.corrected + result.recategorized + result.unchanged;
  const corrected = `${plural(result.corrected, "fix", "fixes")} in a later month added`;
  return `Marked ${plural(n, "payment")} paid to ${cardName}: ${corrected}, ${result.recategorized} moved, ${result.unchanged} already there.`;
}

/** The picker's note on a card: whether it has rows in the books (which decides 19300 or the card's own ledger). */
export const cardRowsText = (c: CardAccount): string =>
  c.rowsInBooks === 0 ? "No transactions in your books yet" : `${plural(c.rowsInBooks, "transaction")} in your books`;

/**
 * What recording the payment to the counterpart's card does, by where the card's own row is booked (the server's
 * `pairing`): it moves to the clearing ledger, it is only marked done, or it can't be recorded to that card here.
 */
export function pairingText(c: CardCounterpart): string {
  const name = c.bookedTo?.name;
  if (c.pairing === "clearing" && name) return `Booked to ${name}; the payment moves there`;
  if (c.pairing === "sameLedger" && name) return `Booked to ${name}; already balances, so it is only marked done`;
  return name
    ? `Booked to ${name}; can't be recorded to this card here`
    : "Split or reversed; can't be recorded to this card here";
}
