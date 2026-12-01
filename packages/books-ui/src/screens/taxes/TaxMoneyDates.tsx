import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import { useSetTaxMoneyPaid } from "../../api/hooks";
import type { Installment, IsoDate, TaxMoney, TaxMoneyDate } from "../../api/types";
import { Button } from "../../components/Button";
import { Checklist, type CoachChecklistItem } from "../../components/coach/Checklist";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useSavedUndoToast } from "../../components/Toast";
import type { AccountantWords } from "../../format/accountant";
import { dayInYear, formatDate } from "../../format/date";
import { dollars } from "../../format/money";

/** The row's line: when it was marked paid, else the amount and whose estimate it is, else that there is none. */
function lineOf(d: TaxMoneyDate, words: AccountantWords, today: IsoDate): string {
  const amount = d.amountCents ? dollars(d.amountCents) : null;
  const paid = d.paidOn ? `Paid ${dayInYear(d.paidOn, today)}` : null;
  if (paid) return amount ? `${amount} · ${paid}` : paid;
  return amount ? `${amount}, ${words.whose} estimate` : "No amount entered";
}

/** The line, and under it in grey the day the amount was entered (the set-aside plan no longer repeats it). */
function detailOf(d: TaxMoneyDate, words: AccountantWords, today: IsoDate): ReactNode {
  const line = lineOf(d, words, today);
  if (!d.amountCents || !d.enteredOn) return line;
  return (
    <>
      {line}
      <span className="mb-taxmoney__entered">{`Entered ${dayInYear(d.enteredOn, today)}`}</span>
    </>
  );
}

/**
 * A past date not marked paid needs the owner only when an amount was entered for it: with none, nothing says a
 * payment was owed, so it stays a quiet "No amount entered" (owner call, 2026-11-30).
 */
function stateOf(d: TaxMoneyDate, place: "past" | "next" | "later"): CoachChecklistItem["state"] {
  if (d.paidOn) return "done";
  return place === "past" && d.amountCents ? "needsYou" : "notYet";
}

/**
 * Where a date stands against the next one: `past` (before it, or every date when none is next), `next`, or `later`.
 * Past dates and the next one can be marked paid (ruling T12); later ones can't.
 */
function placeOf(dates: TaxMoneyDate[], i: number): "past" | "next" | "later" {
  const next = dates.findIndex((d) => d.next);
  if (next === -1 || i < next) return "past";
  return i === next ? "next" : "later";
}

type FormErrors = { field: string | null; message: string | null };
const NO_ERRORS: FormErrors = { field: null, message: null };

/** A 400 on `paidOn` lands beside the date; anything else above the buttons. */
function errorsOf(e: unknown): FormErrors {
  const issues =
    e instanceof ApiError && e.code === "VALIDATION_ERROR"
      ? ((e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [])
      : [];
  const field = issues.find((i) => i.path === "paidOn")?.message ?? null;
  return field ? { field, message: null } : { field: null, message: e instanceof Error ? e.message : String(e) };
}

interface FormProps {
  date: TaxMoneyDate;
  pending: boolean;
  /** Saves the day paid (`null` clears the mark); rejects with the server's reason. */
  onSave: (paidOn: IsoDate | null) => Promise<void>;
  onCancel: () => void;
}

/** The small Mark paid form: the day it was paid (the due date until changed), Save, "Not paid" on a paid date, Cancel. */
function MarkPaidForm({ date, pending, onSave, onCancel }: FormProps) {
  const [value, setValue] = useState<string>(date.paidOn || date.due);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const form = useRef<HTMLFormElement>(null);
  // The button that opened the form is gone: the date takes focus.
  useEffect(() => form.current?.querySelector("input")?.focus(), []);
  const save = (paidOn: IsoDate | null) => void onSave(paidOn).catch((e: unknown) => setErrors(errorsOf(e)));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (value && !pending) save(value);
  };
  return (
    <form ref={form} className="mb-taxmoney__mark-form" onSubmit={onSubmit} noValidate>
      <DateField
        label="Paid on"
        value={value}
        problem={errors.field}
        onChange={(v) => {
          setValue(v);
          setErrors(NO_ERRORS);
        }}
      />
      <ErrorAlert message={errors.message} />
      <div className="mb-taxmoney__mark-actions">
        <Button type="submit" variant="primary" size="sm" disabled={!value || pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {date.paidOn ? (
          <Button size="sm" disabled={pending} onClick={() => save(null)}>
            Not paid
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Saves a paid mark, then offers Undo, which puts back what was there (no mark, or the day it said before). */
function useMarkPaid(taxYear: number, onSaved: () => void) {
  const setPaid = useSetTaxMoneyPaid();
  const savedUndo = useSavedUndoToast();
  const write = async (d: TaxMoneyDate, paidOn: IsoDate | null): Promise<void> => {
    const before = d.paidOn || null;
    await setPaid.mutateAsync({ taxYear, installment: d.installment, paidOn });
    onSaved();
    // `mutateAsync` on the list's own mutation: Undo still works after the form has closed.
    const undo = () => setPaid.mutateAsync({ taxYear, installment: d.installment, paidOn: before });
    savedUndo(undo, paidOn ? "Marked paid" : "Marked not paid");
  };
  return { write, pending: setPaid.isPending };
}

/** Puts focus back on the row's button when its form closes, so the keyboard doesn't fall to the page's top. */
function useReturnFocus(editing: Installment | null) {
  const list = useRef<HTMLElement>(null);
  const last = useRef<Installment | null>(null);
  useEffect(() => {
    if (editing !== null) last.current = editing;
    else if (last.current !== null) {
      list.current?.querySelector<HTMLElement>(`[data-mark="${last.current}"]`)?.focus();
      last.current = null;
    }
  }, [editing]);
  return list;
}

export interface DatesProps {
  money: TaxMoney;
  words: AccountantWords;
  /** Today: a paid or entered day in another year shows its year. */
  today: IsoDate;
  /** The read-only note's id: on the mirror every Mark paid and Change is disabled and described by it. */
  readOnlyNoteId: string | null;
}

/**
 * The year's estimated-tax dates (spec §10.2): each with its amount, or "Paid [day]" with a tick once the owner marked
 * it. Payments are never detected; past dates and the next one have "Mark paid" (a paid one "Change").
 */
export function TaxMoneyDates({ money, words, today, readOnlyNoteId }: DatesProps) {
  const headingId = useId();
  const [editing, setEditing] = useState<Installment | null>(null);
  const mark = useMarkPaid(money.taxYear, () => setEditing(null));
  const list = useReturnFocus(editing);
  const trigger = (d: TaxMoneyDate) => (
    <Button
      size="sm"
      variant={d.paidOn ? "ghost" : "secondary"}
      data-mark={d.installment}
      disabled={readOnlyNoteId !== null}
      aria-describedby={readOnlyNoteId ?? undefined}
      onClick={() => setEditing(d.installment)}
    >
      {d.paidOn ? "Change" : "Mark paid"}
    </Button>
  );
  const items = money.dates.map((d, i): CoachChecklistItem => {
    const place = placeOf(money.dates, i);
    const open = editing === d.installment && readOnlyNoteId === null;
    return {
      id: String(d.installment),
      state: stateOf(d, place),
      title: formatDate(d.due, "long"),
      detail: detailOf(d, words, today),
      actions: open ? (
        <MarkPaidForm
          date={d}
          pending={mark.pending}
          onSave={(paidOn) => mark.write(d, paidOn)}
          onCancel={() => setEditing(null)}
        />
      ) : place !== "later" ? (
        trigger(d)
      ) : null,
    };
  });
  return (
    <section ref={list} className="mb-taxmoney__dates" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-taxmoney__heading">{`${money.taxYear} estimated tax dates`}</h2>
      <Checklist items={items} />
    </section>
  );
}
