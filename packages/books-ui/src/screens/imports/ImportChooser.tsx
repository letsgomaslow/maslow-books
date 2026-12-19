import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useNeedsYou, useSourceAccounts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ImportStatementKind, SourceAccount } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { AccountForm } from "../accounts/AccountForm";
import { continueText } from "../home/needsYouText";
import { UploadStep } from "./UploadStep";

const CHOICES: { kind: ImportStatementKind; title: string; line: string }[] = [
  {
    kind: "bank",
    title: "Bank account statement",
    line: " — checking, savings or cash (your bank's QuickBooks file, CSV or PDF)",
  },
  { kind: "card", title: "Credit card statement", line: " (your card's QuickBooks file, CSV or PDF)" },
];

function KindChoices(props: { value: ImportStatementKind | null; onChoose: (k: ImportStatementKind) => void }) {
  const headingId = useId();
  return (
    <section className="mb-import__step" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        What are you bringing in?
      </h2>
      <ul className="mb-import__choices">
        {CHOICES.map((c) => (
          <li key={c.kind}>
            <button
              type="button"
              className="mb-import__choice"
              aria-pressed={props.value === c.kind}
              onClick={() => props.onChoose(c.kind)}
            >
              <strong>{c.title}</strong>
              {c.line}
            </button>
          </li>
        ))}
        <li>
          <Link className="mb-import__choice" to="/receipts/upload">
            <strong>Receipts</strong> (photos or PDFs)
          </Link>
        </li>
      </ul>
    </section>
  );
}

const inClass = (kind: ImportStatementKind) => (a: SourceAccount) => a.accountClass === kind && !a.archived;

interface AccountPickerProps {
  kind: ImportStatementKind;
  value: string | null;
  onChange: (accountId: string) => void;
}

/** The accounts of the chosen class, with "Add an account" inline (the new one is then chosen). */
function AccountPicker({ kind, value, onChange }: AccountPickerProps) {
  const { readOnly } = useCompany();
  const accounts = useSourceAccounts();
  const [adding, setAdding] = useState(false);
  const name = useId();
  const question = kind === "card" ? "Which card?" : "Which account?";
  const options = (accounts.data ?? []).filter(inClass(kind));
  return (
    <fieldset className="mb-import__step mb-field">
      <legend className="mb-section-title">{question}</legend>
      <ErrorAlert message={accounts.error ? `Could not load accounts: ${accounts.error.message}` : null} />
      {accounts.data && options.length === 0 ? (
        <p className="mb-muted">{kind === "card" ? "No credit cards yet." : "No bank accounts yet."}</p>
      ) : null}
      <div role="radiogroup" aria-label={question} className="mb-accounts__kind-list">
        {options.map((a) => (
          <label key={a.id} className="mb-accounts__kind">
            <input type="radio" name={name} checked={value === a.id} onChange={() => onChange(a.id)} />
            {a.last4 ? `${a.name} ••${a.last4}` : a.name}
          </label>
        ))}
      </div>
      {readOnly || adding ? null : (
        <Button size="sm" onClick={() => setAdding(true)}>
          Add an account
        </Button>
      )}
      {adding ? (
        <AccountForm
          initialKind={kind === "card" ? "creditCard" : "checking"}
          onDone={(saved) => {
            setAdding(false);
            if (saved) onChange(saved.id);
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** `?setup=1`: opened from onboarding, which this link returns to. */
export const SETUP_PARAM = "setup";

/** "Back to setup" while the screen was opened from onboarding's "Bring in your transactions" step. */
export function BackToSetup() {
  const [params] = useSearchParams();
  if (params.get(SETUP_PARAM) !== "1") return null;
  return <Link to="/onboarding/data">Back to setup</Link>;
}

/**
 * "Continue where you left off": each import still waiting on a decision (a file or a Mercury sync), from Needs you.
 * Nothing while it loads, fails or has none.
 */
function ContinueList() {
  const needs = useNeedsYou();
  const waiting = (needs.data?.items ?? []).flatMap((i) => (i.kind === "continueImport" ? [i] : []));
  if (waiting.length === 0) return null;
  return (
    <ul className="mb-import__continue" aria-label="Continue where you left off">
      {waiting.map((i) => (
        <li key={i.batchId}>
          <Link to={`/import/${encodeURIComponent(i.batchId)}`}>{continueText(i.name, i.rows)}</Link>
        </li>
      ))}
    </ul>
  );
}

const kindParam = (v: string | null): ImportStatementKind | null => (v === "bank" || v === "card" ? v : null);

/**
 * `/import`: what kind of statement, which account, then the files (one import each). `?kind=…&account=…` start with
 * them chosen (onboarding's upload cards).
 */
export function ImportChooser() {
  const [params] = useSearchParams();
  const [kind, setKind] = useState<ImportStatementKind | null>(() => kindParam(params.get("kind")));
  const [accountId, setAccountId] = useState<string | null>(() => (kind ? params.get("account") : null));
  const choose = (k: ImportStatementKind) => {
    setKind(k);
    setAccountId(null);
  };
  return (
    <div className="mb-report mb-import">
      <PageHeader
        title="Import"
        subtitle={`Bring in a statement file from a bank or card. Accounts connected to ${BANK_CONNECTION_NAME} sync on their own.`}
        actions={<BackToSetup />}
      />
      <ContinueList />
      <KindChoices value={kind} onChoose={choose} />
      {kind ? <AccountPicker kind={kind} value={accountId} onChange={setAccountId} /> : null}
      {kind && accountId ? <UploadStep kind={kind} sourceAccountId={accountId} /> : null}
    </div>
  );
}
