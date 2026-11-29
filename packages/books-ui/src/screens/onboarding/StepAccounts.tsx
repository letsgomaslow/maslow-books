import { useId, useState } from "react";
import { useSourceAccounts } from "../../api/hooks";
import type { SourceAccount, SourceAccountKind } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { AccountForm, KIND_LABELS } from "../accounts/AccountForm";
import { StepFooter, StepHeading, useGoToStep } from "./parts";

/** The kinds offered as cards, each with what it is for. */
const KIND_CARDS: [SourceAccountKind, string][] = [
  ["checking", "Everyday business banking"],
  ["savings", "Reserves and interest"],
  ["creditCard", "Cards you pay off"],
  ["loan", "Money the business owes over time"],
  ["cash", "Petty cash and cash sales"],
];

function KindCards(props: { chosen: SourceAccountKind | null; onChoose: (k: SourceAccountKind | null) => void }) {
  const id = useId();
  return (
    <ul className="mb-import__choices mb-onboarding__kinds" aria-label="Account types">
      {KIND_CARDS.map(([kind, line]) => (
        <li key={kind}>
          <button
            type="button"
            className="mb-import__choice"
            aria-pressed={props.chosen === kind}
            aria-label={KIND_LABELS[kind]}
            aria-describedby={`${id}-${kind}`}
            onClick={() => props.onChoose(props.chosen === kind ? null : kind)}
          >
            <strong>{KIND_LABELS[kind]}</strong>
            <span id={`${id}-${kind}`} className="mb-onboarding__card-line">
              {line}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const accountLine = (a: SourceAccount): string =>
  [a.kind ? KIND_LABELS[a.kind] : null, a.institution, a.last4 ? `••${a.last4}` : null].filter(Boolean).join(" · ");

function AddedAccounts({ accounts }: { accounts: SourceAccount[] }) {
  const headingId = useId();
  return (
    <section className="mb-onboarding__added" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        {accounts.length > 0 ? `Added (${accounts.length})` : "Added"}
      </h2>
      {accounts.length === 0 ? (
        <p className="mb-muted">No accounts yet. Choose a type above to add the first one.</p>
      ) : (
        <ul aria-label="Added accounts" className="mb-onboarding__list">
          {accounts.map((a) => (
            <li key={a.id}>
              <strong>{a.name}</strong> <span className="mb-muted">{accountLine(a)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Step 3: each bank account, card and loan the books are kept for; Continue needs one (or skip for now). */
export function StepAccounts() {
  const accounts = useSourceAccounts();
  const [kind, setKind] = useState<SourceAccountKind | null>(null);
  const go = useGoToStep();
  const list = (accounts.data ?? []).filter((a) => !a.archived);
  return (
    <div className="mb-onboarding__form">
      <StepHeading
        title="Which accounts does the business use?"
        lead="Add each bank account, card and loan you keep books for."
      />
      <KindCards chosen={kind} onChoose={setKind} />
      {kind ? (
        <section className="mb-import__panel" aria-label={`New ${KIND_LABELS[kind].toLowerCase()} account`}>
          <AccountForm key={kind} initialKind={kind} onDone={() => setKind(null)} />
        </section>
      ) : null}
      <ErrorAlert message={accounts.error ? `Could not load accounts: ${accounts.error.message}` : null} />
      <AddedAccounts accounts={list} />
      <StepFooter back="details">
        {list.length === 0 ? (
          <Button size="lg" onClick={() => go("data")}>
            Skip — I'll add them later
          </Button>
        ) : null}
        <Button variant="primary" size="lg" disabled={list.length === 0} onClick={() => go("data")}>
          Continue
        </Button>
      </StepFooter>
      {list.length === 0 ? <p className="mb-muted">Add at least one account to continue, or skip for now.</p> : null}
    </div>
  );
}
