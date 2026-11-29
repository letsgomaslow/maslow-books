import { useState } from "react";
import { Link } from "react-router";
import { useChecklist, useCloseBooks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ChecklistItem, IsoDate, StartingBalanceFix } from "../../api/types";
import { Button } from "../../components/Button";
import { CategorizeLink } from "../../components/CategorizeLink";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { addMonths, formatDate, isIsoDate, lastDay, monthOf, nextDay } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { StartingBalanceFixOffer } from "../accounts/StartingBalanceFixOffer";
import { useCloseDateWrite } from "./closeShared";

export interface CloseDialogProps {
  /** Today's date (`YYYY-MM-DD`); the picker opens on the last day of the month before it. */
  today: IsoDate;
  /** Opens on this date instead (`/month-end/lock?date=`). */
  initialDate?: IsoDate;
  /** The read-only copy: show the checklist only, with no Lock button. */
  readOnly: boolean;
  onClose: () => void;
}

/** The last day of the month before `today`, by string date math. */
export const previousMonthEnd = (today: IsoDate): IsoDate => lastDay(addMonths(monthOf(today), -1));

/** The first day a lock covers: the day after the current lock, else the books' start (never after `date`). */
export function windowStart(current: IsoDate | null, booksStartDate: IsoDate | undefined, date: IsoDate): IsoDate {
  return current ? nextDay(current) : (booksStartDate ?? date);
}

/** Where to fix a failing item: the screen filtered to the window being locked. */
export function itemLink(item: ChecklistItem, from: IsoDate, to: IsoDate): { to: string; label: string } {
  const range = `from=${from}&to=${to}`;
  if (item.key === "unreviewed")
    return { to: `/transactions?review=unreviewed&${range}`, label: "Review transactions" };
  if (item.key === "bankMatch") return { to: "/reconciliation", label: "Check against the bank" };
  if (item.key === "noStatement") return { to: "/reconciliation", label: "Add statements" };
  return { to: "/cleanup-tasks", label: "Open To fix" };
}

/** The uncategorized item's link where the General ledger shows journal-only lines the transactions list doesn't. */
export function generalLedgerLink(item: ChecklistItem, from: IsoDate, to: IsoDate): { to: string; label: string } {
  const only = item.ledgerId ? `&ledger=${item.ledgerId}` : "";
  return { to: `/reports/general-ledger?from=${from}&to=${to}${only}`, label: "View in General ledger" };
}

/**
 * Lock the books through a chosen date: the readiness checks with ✓ / ✗ (or ! for "Months with no statement", which
 * is shown but never blocks), counts, amounts and links to fix them, and, under a failing "Bank statements match", the
 * starting-balance fix for each account that is off by the same amount every month. "Lock" can be pressed only when
 * the server says `canClose` (until then, and while locking, it is `aria-disabled` and a press does nothing); a
 * refusal shows the server's message.
 */
export function CloseDialog({ today, initialDate, readOnly, onClose }: CloseDialogProps) {
  const company = useCompany().company;
  const [date, setDate] = useState(() => initialDate ?? previousMonthEnd(today));
  const valid = isIsoDate(date);
  const checklist = useChecklist(valid ? date : null);
  const close = useCloseDateWrite(useCloseBooks(), (d) => `Locked through ${formatDate(d, "long")}`, onClose);
  const data = checklist.data?.date === date ? checklist.data : undefined;
  const current = data?.currentCloseDate ?? company?.closeDate ?? null;
  const from = windowStart(current, company?.booksStartDate, date);
  // Held down (`aria-disabled`, still focusable) until the server says `canClose`, and while locking.
  const held = !data?.canClose || close.pending;
  const footer = (
    <>
      <Button onClick={onClose}>{readOnly ? "Done" : "Cancel"}</Button>
      {readOnly ? null : (
        <Button variant="primary" aria-disabled={held || undefined} onClick={held ? undefined : () => close.run(date)}>
          {close.pending ? "Locking…" : "Lock"}
        </Button>
      )}
    </>
  );
  const status = current ? `Locked through ${formatDate(current, "long")}.` : "No month is locked yet.";
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={readOnly ? "What's left before locking" : "Lock a month"}
      description={`${status} Locking stops changes to every transaction up to the date you choose.`}
      footer={footer}
    >
      <DateField
        label="Lock through"
        className="mb-close__date"
        value={date}
        onChange={(next) => {
          setDate(next);
          close.clearError();
        }}
      />
      <ChecklistBody
        query={checklist}
        items={data?.items}
        fixes={data?.startingBalanceFixes ?? []}
        valid={valid}
        from={from}
        to={date}
      />
      <ErrorAlert message={close.error} />
    </Dialog>
  );
}

interface ChecklistBodyProps {
  query: ReturnType<typeof useChecklist>;
  items: ChecklistItem[] | undefined;
  fixes: StartingBalanceFix[];
  valid: boolean;
  from: IsoDate;
  to: IsoDate;
}

function ChecklistBody({ query, items, fixes, valid, from, to }: ChecklistBodyProps) {
  if (!valid) return <p className="mb-report__note">Choose a date to see the checklist.</p>;
  const load = loadState({ data: items, error: query.error });
  if (load.kind === "failed") {
    return <ErrorAlert message={`Could not load the checklist: ${load.error.message}`} />;
  }
  if (!items) return <p className="mb-report__loading">Checking…</p>;
  return (
    <ul className="mb-close__items" aria-label="Before locking">
      {items.map((item) => (
        <ChecklistRow key={item.key} item={item} fixes={fixes} from={from} to={to} />
      ))}
    </ul>
  );
}

const months = (n: number): string => `${n} ${n === 1 ? "month" : "months"}`;

/** The count as words where a bare number would read as the opposite (G21): `2 months don't match your bank`. */
export function countText(item: ChecklistItem): string {
  if (item.key === "noStatement") return months(item.count);
  if (item.key !== "bankMatch" || item.count === 0) return String(item.count);
  return `${months(item.count)} ${item.count === 1 ? "doesn't" : "don't"} match your bank`;
}

/** ✓ passing, ✗ blocking, ! shown only (a failing item that doesn't block locking). */
const markOf = (item: ChecklistItem): string => (item.ok ? "✓" : item.blocks ? "✗" : "!");

/**
 * `✓ Transactions to review 0`, or `✗ Transactions to review 1` with a link to fix it (labels come from core); a
 * failing item that doesn't block (`! Months with no statement 3 months`) says so in words, and a failing bank match
 * says what it counts (`✗ Bank statements match 2 months don't match your bank`, G21).
 */
function ChecklistRow({
  item,
  fixes,
  from,
  to,
}: {
  item: ChecklistItem;
  fixes: StartingBalanceFix[];
  from: IsoDate;
  to: IsoDate;
}) {
  const link = item.ok || item.key === "uncategorized" ? null : itemLink(item, from, to);
  return (
    <li className="mb-close__item" data-ok={item.ok || undefined}>
      <span className="mb-close__mark">{markOf(item)}</span> <span className="mb-close__label">{item.label}</span>{" "}
      <span className="mb-close__count mb-num">{countText(item)}</span>
      {item.amountCents !== null && item.count > 0 ? (
        <span className="mb-close__amount mb-num">{` · ${dollars(item.amountCents)}`}</span>
      ) : null}
      {!item.ok && !item.blocks ? <span className="mb-close__note"> · Doesn't block locking</span> : null}
      {link ? (
        <Link className="mb-close__link" to={link.to}>
          {link.label}
        </Link>
      ) : null}
      {!item.ok && item.key === "uncategorized" ? (
        <CategorizeLink className="mb-close__link" from={from} to={to} fallback={generalLedgerLink(item, from, to)} />
      ) : null}
      <CarryOver cents={item.carryOverCents} />
      {item.key === "bankMatch"
        ? fixes.map((fix) => <StartingBalanceFixOffer key={fix.sourceAccountId} fix={fix} explain />)
        : null}
    </li>
  );
}

/** A balance left by locked months: fixed with Fix in a later month, so it never blocks locking. */
function CarryOver({ cents }: { cents: string | null }) {
  if (cents === null || toBigCents(cents) === 0n) return null;
  return (
    <p className="mb-close__carry">
      {`Carried over from locked months: ${dollars(cents)}. Fix it in a later month.`}{" "}
      <Link className="mb-close__link" to="/cleanup-tasks">
        Open To fix
      </Link>
    </p>
  );
}
