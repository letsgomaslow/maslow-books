import { type FormEvent, useId, useState } from "react";
import { useCreateSourceAccount } from "../../api/hooks";
import type { SourceAccount, SourceAccountCreateInput, SourceAccountKind } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { useToast } from "../../components/Toast";
import { isIsoDate } from "../../format/date";
import { parseDecimalCents } from "../../format/money";
import { TextField } from "../chart/fields";

/** The kinds in the order the form offers them, with plain labels. */
export const KIND_LABELS: Record<SourceAccountKind, string> = {
  checking: "Checking",
  savings: "Savings",
  creditCard: "Credit card",
  loan: "Loan",
  cash: "Cash",
  other: "Other",
};

const CLASS_LABELS = { bank: "Bank account", card: "Credit card", loan: "Loan" } as const;

/** The user's word for the account when they gave one, else what its ledger says (Mercury accounts). */
export const accountType = (a: SourceAccount): string => (a.kind ? KIND_LABELS[a.kind] : CLASS_LABELS[a.accountClass]);

interface Draft {
  kind: SourceAccountKind;
  name: string;
  institution: string;
  last4: string;
  openingAmount: string;
  openingDate: string;
}

/** Spec §5.9. "Opening balance" is what the CPA's statement calls it, so it sits in a marked span. */
const STARTING_BALANCE_HINT = (
  <>
    What the account held at the start of that day. It's the <span data-cpa-word>opening balance</span> on your first
    statement. <HelpTerm id="starting-balance" />
  </>
);

const EMPTY: Draft = { kind: "checking", name: "", institution: "", last4: "", openingAmount: "", openingDate: "" };

export type Problems = Partial<Record<"name" | "last4" | "openingAmount" | "openingDate", string>>;

/** The fields both account forms validate. */
export type AccountFields = Pick<Draft, "name" | "last4" | "openingAmount" | "openingDate">;

/** What is wrong with the name, last 4 and starting balance; shared by the add and edit forms. */
export function problemsOf(d: AccountFields): Problems {
  const p: Problems = {};
  const name = d.name.trim();
  if (name === "") p.name = "Enter an account name";
  else if (name.length > 120) p.name = "Use at most 120 characters";
  if (d.last4.trim() !== "" && !/^\d{4}$/.test(d.last4.trim())) p.last4 = "Enter exactly 4 digits";
  const hasOpening = d.openingAmount.trim() !== "" || d.openingDate !== "";
  if (hasOpening && parseDecimalCents(d.openingAmount) === null) p.openingAmount = "Enter an amount, e.g. 2,500.00";
  if (hasOpening && !isIsoDate(d.openingDate)) p.openingDate = "Choose the date of the starting balance";
  return p;
}

/** The request body: only the fields the user filled in. */
function inputOf(d: Draft): SourceAccountCreateInput {
  const input: SourceAccountCreateInput = { kind: d.kind, name: d.name.trim() };
  if (d.institution.trim()) input.institution = d.institution.trim();
  if (d.last4.trim()) input.last4 = d.last4.trim();
  const cents = parseDecimalCents(d.openingAmount);
  if (cents !== null && isIsoDate(d.openingDate)) {
    input.openingBalance = { date: d.openingDate, amountCents: cents.toString() };
  }
  return input;
}

function KindField({ value, onChange }: { value: SourceAccountKind; onChange: (k: SourceAccountKind) => void }) {
  const name = useId();
  return (
    <fieldset className="mb-field mb-accounts__kinds">
      <legend className="mb-field__label">Account type</legend>
      <div role="radiogroup" aria-label="Account type" className="mb-accounts__kind-list">
        {(Object.keys(KIND_LABELS) as SourceAccountKind[]).map((kind) => (
          <label key={kind} className="mb-accounts__kind">
            <input type="radio" name={name} checked={value === kind} onChange={() => onChange(kind)} />
            {KIND_LABELS[kind]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface AccountFormProps {
  /** Called with the new account once saved; with nothing on Cancel. */
  onDone: (saved?: SourceAccount) => void;
  /** The type the form starts on (the import chooser's card flow starts on Credit card). */
  initialKind?: SourceAccountKind;
  /** Keep `initialKind` with no choice of type (the card-payment worksheet adds only cards). */
  kindFixed?: boolean;
}

/** The type, shown as text when it can't be changed. */
function FixedKind({ kind }: { kind: SourceAccountKind }) {
  return (
    <div className="mb-field">
      <span className="mb-field__label">Account type</span>
      <span>{KIND_LABELS[kind]}</span>
    </div>
  );
}

/** Add an account: type, name, institution, last 4 and an optional starting balance (statement terms). */
export function AccountForm({ onDone, initialKind, kindFixed = false }: AccountFormProps) {
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, kind: initialKind ?? EMPTY.kind });
  const [tried, setTried] = useState(false);
  const create = useCreateSourceAccount();
  const toast = useToast();
  const problems = tried ? problemsOf(draft) : {};
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.keys(problemsOf(draft)).length > 0) return;
    const saved = await create.mutateAsync(inputOf(draft)).catch(() => null);
    if (!saved) return;
    toast.show(`Added ${saved.name}`, { tone: "success" });
    onDone(saved);
  };
  return (
    <form className="mb-accounts__form" onSubmit={(e) => void submit(e)}>
      {kindFixed ? (
        <FixedKind kind={draft.kind} />
      ) : (
        <KindField value={draft.kind} onChange={(kind) => set({ kind })} />
      )}
      <TextField
        label="Account name"
        value={draft.name}
        disabled={false}
        problem={problems.name}
        onChange={(name) => set({ name })}
      />
      <TextField
        label="Institution"
        value={draft.institution}
        disabled={false}
        hint="The bank or card issuer, e.g. Chase"
        onChange={(institution) => set({ institution })}
      />
      <TextField
        label="Last 4 digits"
        value={draft.last4}
        disabled={false}
        inputMode="numeric"
        hint="Shown to tell accounts apart; never the full number"
        problem={problems.last4}
        onChange={(last4) => set({ last4 })}
      />
      <TextField
        label="Starting balance"
        value={draft.openingAmount}
        disabled={false}
        hint={STARTING_BALANCE_HINT}
        problem={problems.openingAmount}
        onChange={(openingAmount) => set({ openingAmount })}
      />
      <DateField
        label="Starting balance date"
        value={draft.openingDate}
        problem={problems.openingDate}
        onChange={(openingDate) => set({ openingDate })}
      />
      <ErrorAlert message={create.error ? `Could not add the account: ${create.error.message}` : null} />
      <div className="mb-settings__actions">
        <Button onClick={() => onDone()}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Save account"}
        </Button>
      </div>
    </form>
  );
}
