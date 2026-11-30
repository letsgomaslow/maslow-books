import { type FormEvent, type ReactNode, useState } from "react";
import { ApiError } from "../../api/client";
import {
  useAccountantWords,
  useBusinessProfile,
  useEstimatedTax,
  useSourceAccounts,
  useTaxMoneySettings,
  useUpdateTaxMoneySettings,
} from "../../api/hooks";
import type {
  EstimatedTaxDate,
  Installment,
  IsoDate,
  SourceAccount,
  TaxMoneySettings,
  TaxMoneySettingsBody,
} from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { SidePanel } from "../../components/SidePanel";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, parseDecimalCents } from "../../format/money";
import { SelectField, TextField } from "../chart/fields";
import { accountLabel, NOT_TRACKED_TEXT, percentOf } from "../home/estimatedTax";
import { TaxYearPicker } from "../taxes/TaxYearPicker";
import { Section } from "./Section";

const intro = (who: string): string =>
  `Amounts and the set-aside rate come from ${who}. Home compares the next amount with what's in the ` +
  "account you keep tax money in. Maslow Books doesn't calculate tax and never moves money.";
/** The section's own name: the Tax money page already has its title, so the region is named for what it holds. */
const SECTION_TITLE = "Set-aside plan";
const rateLabel = (who: string): string => `Set-aside rate from ${who} (%)`;
const RATE_ERROR = "Enter a rate from 0.01% to 100%";
const AMOUNT_ERROR = "Enter an amount more than $0.00, or leave it blank";
const INSTALLMENTS: readonly Installment[] = [1, 2, 3, 4];

const long = (iso: IsoDate): string => formatDate(iso, "long");
/** Shown in place of the dates' amounts while none has been entered. */
const noAmountsYet = (who: string): string => `Ask ${who} how much to set aside each quarter, then enter it here.`;
const entered = (on: IsoDate): string => `(you entered it ${long(on)})`;
/** `Jan 15, 2027 (Sep 1–Dec 31)`: a due date and the period it covers. */
const dateLabel = (d: EstimatedTaxDate): string => `${long(d.due)} (${d.period})`;

/** The years offered: last year through next year, newest first. */
const yearsAround = (today: IsoDate): number[] => {
  const y = Number(today.slice(0, 4));
  return [y + 1, y, y - 1];
};

/**
 * Tax money: the account the owner keeps tax money in, the accountant's set-aside rate and amount for
 * each estimated-tax date, read-only until "Edit tax money". Partnerships aren't tracked; the mirror only views.
 */
export function TaxMoneySection({ readOnly, today }: { readOnly: boolean; today: IsoDate }) {
  const profile = useBusinessProfile();
  const { who } = useAccountantWords();
  const [year, setYear] = useState<number | undefined>(undefined);
  const settings = useTaxMoneySettings(year);
  const shown = year ?? settings.data?.taxYear;
  const dates = useEstimatedTax(shown);
  const accounts = useSourceAccounts();
  const [editing, setEditing] = useState(false);
  const partnership = profile.data?.taxClassification === "partnership_1065";
  // While another year loads, the query keeps the previous year's settings as a placeholder: never show or edit
  // them under the new year's dates (a save would write to the old year).
  const loaded =
    settings.data?.taxYear === shown && dates.data?.taxYear === shown && settings.data && dates.data && accounts.data;
  const failure = useLoadFailure([settings, dates, accounts]);
  if (partnership) {
    return (
      <Section title={SECTION_TITLE} id="tax-money">
        <p className="mb-settings__text">{NOT_TRACKED_TEXT}</p>
      </Section>
    );
  }
  // A failed load says why, with Try again, rather than "Loading…" for good.
  let body: ReactNode = <p className="mb-report__loading">Loading tax money…</p>;
  if (failure) body = <LoadFailureAlert what="Could not load tax money" failure={failure} />;
  else if (loaded) {
    body = (
      <TaxMoneyFacts settings={settings.data} dates={dates.data.dates} accounts={accounts.data} readOnly={readOnly} />
    );
  }
  return (
    <Section title={SECTION_TITLE} id="tax-money">
      <p className="mb-settings__text">{intro(who)}</p>
      {shown === undefined ? null : <YearPicker shown={shown} today={today} onChange={setYear} />}
      {body}
      {readOnly ? (
        <p className="mb-settings__text">This is a read-only copy, so tax money can't be changed here.</p>
      ) : null}
      <div className="mb-settings__actions">
        <Button disabled={readOnly || !loaded} onClick={() => setEditing(true)}>
          Edit tax money
        </Button>
      </div>
      <SidePanel open={editing && !readOnly} onClose={() => setEditing(false)} title="Tax money" width={520}>
        {loaded ? (
          <TaxMoneyForm
            settings={settings.data}
            dates={dates.data.dates}
            accounts={accounts.data}
            onDone={() => setEditing(false)}
          />
        ) : null}
      </SidePanel>
    </Section>
  );
}

/** The year picker: last year through next year, plus the shown year when it's outside them. */
function YearPicker({ shown, today, onChange }: { shown: number; today: IsoDate; onChange: (y: number) => void }) {
  const years = yearsAround(today);
  return <TaxYearPicker years={years.includes(shown) ? years : [shown, ...years]} value={shown} onChange={onChange} />;
}

interface FactsProps {
  settings: TaxMoneySettings;
  dates: EstimatedTaxDate[];
  accounts: SourceAccount[];
}

/** `readOnly`: the read-only copy can't enter amounts, so it isn't told to. */
function TaxMoneyFacts({ settings, dates, accounts, readOnly }: FactsProps & { readOnly: boolean }) {
  const { who } = useAccountantWords();
  const account = accounts.find((a) => a.id === settings.taxAccountId);
  const accountText = account
    ? `${accountLabel(account.name, account.last4)}${account.archived ? " (archived)" : ""}`
    : "None";
  const rate = settings.rate;
  const rows: [string, string][] = [
    ["Tax account", accountText],
    [`Set-aside rate from ${who}`, rate ? `${percentOf(rate.basisPoints)}% ${entered(rate.enteredOn)}` : "Not set"],
    ...(settings.amounts.length === 0
      ? []
      : dates.map((d, i): [string, string] => {
          const amount = settings.amounts.find((a) => a.installment === i + 1);
          return [
            dateLabel(d),
            amount ? `$${formatCents(amount.amountCents)} ${entered(amount.enteredOn)}` : "No amount entered",
          ];
        })),
  ];
  return (
    <>
      <dl className="mb-facts mb-settings__facts">
        {rows.map(([term, value]) => (
          <div key={term} className="mb-facts__row">
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {settings.amounts.length === 0 && !readOnly ? <p className="mb-settings__text">{noAmountsYet(who)}</p> : null}
    </>
  );
}

interface Draft {
  account: string;
  rate: string;
  amounts: string[];
}

type FieldKey = "taxAccountId" | "rateBasisPoints" | `amount${Installment}`;
type FieldErrors = Partial<Record<FieldKey, string>>;

const draftOf = (s: TaxMoneySettings): Draft => ({
  account: s.taxAccountId ?? "",
  rate: s.rate ? percentOf(s.rate.basisPoints) : "",
  amounts: INSTALLMENTS.map((i) => {
    const a = s.amounts.find((x) => x.installment === i);
    return a ? formatCents(a.amountCents) : "";
  }),
});

/** "27.5" → 2750 basis points by string math; "" → null; anything else (or out of range) → undefined. */
function parseRate(input: string): number | null | undefined {
  const text = input.trim().replace(/%$/, "").trim();
  if (text === "") return null;
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return undefined;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bp >= 1 && bp <= 10_000 ? bp : undefined;
}

/** Typed dollars to cents; "" → null; malformed or not more than zero → undefined. */
function parseAmount(input: string): bigint | null | undefined {
  if (input.trim() === "") return null;
  const cents = parseDecimalCents(input);
  return cents !== null && cents > 0n ? cents : undefined;
}

function draftErrors(d: Draft): FieldErrors {
  const errors: FieldErrors = {};
  if (parseRate(d.rate) === undefined) errors.rateBasisPoints = RATE_ERROR;
  d.amounts.forEach((a, i) => {
    if (parseAmount(a) === undefined) errors[`amount${(i + 1) as Installment}`] = AMOUNT_ERROR;
  });
  return errors;
}

/** Only what changed, for a valid draft: the account, the rate and each changed amount (`null` clears). */
function bodyOf(s: TaxMoneySettings, d: Draft): TaxMoneySettingsBody {
  const body: TaxMoneySettingsBody = { taxYear: s.taxYear };
  if (d.account !== (s.taxAccountId ?? "")) body.taxAccountId = d.account || null;
  const rate = parseRate(d.rate);
  if (rate !== undefined && rate !== (s.rate?.basisPoints ?? null)) body.rateBasisPoints = rate;
  const amounts = INSTALLMENTS.flatMap((i) => {
    const next = parseAmount(d.amounts[i - 1] ?? "");
    const current = s.amounts.find((a) => a.installment === i)?.amountCents ?? null;
    if (next === undefined || (next?.toString() ?? null) === current) return [];
    return [{ installment: i, amountCents: next === null ? null : next.toString() }];
  });
  if (amounts.length > 0) body.amounts = amounts;
  return body;
}

/** A 400's field issues on this form's fields; anything else is a message above the buttons. */
function serverErrors(e: Error): { fields: FieldErrors; message: string | null } {
  const issues =
    e instanceof ApiError && e.code === "VALIDATION_ERROR"
      ? ((e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [])
      : [];
  const fields: FieldErrors = {};
  for (const issue of issues) {
    if (issue.path === "taxAccountId" || issue.path === "rateBasisPoints") fields[issue.path] = issue.message;
  }
  return Object.keys(fields).length > 0 ? { fields, message: null } : { fields, message: e.message };
}

function accountOptions(accounts: SourceAccount[], current: string | null): [string, string][] {
  const live = accounts.filter((a) => a.accountClass === "bank" && !a.archived);
  const options: [string, string][] = [
    ["", "None"],
    ...live.map((a): [string, string] => [a.id, accountLabel(a.name, a.last4)]),
  ];
  const kept = accounts.find((a) => a.id === current && !live.includes(a));
  if (kept) options.push([kept.id, `${accountLabel(kept.name, kept.last4)} (archived)`]);
  return options;
}

interface FormProps extends FactsProps {
  onDone: () => void;
}

type ServerErrors = { fields: FieldErrors; message: string | null };

/** Saves the body; a field refusal lands beside its field, anything else above the buttons. */
function useSaveTaxMoney(onDone: () => void) {
  const [server, setServer] = useState<ServerErrors>({ fields: {}, message: null });
  const update = useUpdateTaxMoneySettings();
  const toast = useToast();
  const save = (body: TaxMoneySettingsBody) =>
    update.mutate(body, {
      onSuccess: () => {
        toast.show("Tax money saved", { tone: "success" });
        onDone();
      },
      onError: (err) => setServer(serverErrors(err)),
    });
  const clear = (field: FieldKey) =>
    setServer(({ fields: { [field]: _, ...rest }, message }) => ({ fields: rest, message }));
  return { save, clear, server, pending: update.isPending };
}

/** Edit the account, the rate and the year's four amounts; Save sends only what changed. */
function TaxMoneyForm({ settings, dates, accounts, onDone }: FormProps) {
  const [draft, setDraft] = useState(() => draftOf(settings));
  const saver = useSaveTaxMoney(onDone);
  const errors: FieldErrors = { ...saver.server.fields, ...draftErrors(draft) };
  const body = bodyOf(settings, draft);
  const ready = Object.keys(body).length > 1 && Object.keys(errors).length === 0 && !saver.pending;
  const set = (next: Partial<Draft>, field: FieldKey) => {
    setDraft((d) => ({ ...d, ...next }));
    saver.clear(field);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) saver.save(body);
  };
  return (
    <form className="mb-ledger-form" onSubmit={onSubmit} noValidate>
      <TaxMoneyFields
        draft={draft}
        errors={errors}
        dates={dates}
        options={accountOptions(accounts, settings.taxAccountId)}
        set={set}
      />
      <ErrorAlert message={saver.server.message} />
      <div className="mb-form-actions">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          {saver.pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

interface FieldsProps {
  draft: Draft;
  errors: FieldErrors;
  dates: EstimatedTaxDate[];
  options: [string, string][];
  set: (next: Partial<Draft>, field: FieldKey) => void;
}

/** The account, the rate, and one amount per due date, labelled by the date and its period. */
function TaxMoneyFields({ draft, errors, dates, options, set }: FieldsProps) {
  const { who } = useAccountantWords();
  return (
    <div className="mb-ledger-form__fields">
      <SelectField
        label="Tax account"
        value={draft.account}
        options={options}
        disabled={false}
        problem={errors.taxAccountId}
        onChange={(v) => set({ account: v }, "taxAccountId")}
      />
      <TextField
        label={rateLabel(who)}
        value={draft.rate}
        disabled={false}
        problem={errors.rateBasisPoints}
        onChange={(v) => set({ rate: v }, "rateBasisPoints")}
      />
      {dates.map((d, i) => {
        const key = `amount${(i + 1) as Installment}` as const;
        return (
          <TextField
            key={d.due}
            label={dateLabel(d)}
            value={draft.amounts[i] ?? ""}
            disabled={false}
            problem={errors[key]}
            onChange={(v) => set({ amounts: draft.amounts.map((a, j) => (j === i ? v : a)) }, key)}
          />
        );
      })}
    </div>
  );
}
