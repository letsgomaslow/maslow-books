import { type ReactNode, useId, useState } from "react";
import { Link } from "react-router";
import {
  useDetectMercurySign,
  useLoadMercuryStatements,
  useMercuryAccounts,
  useRefreshMercuryAccounts,
} from "../../api/hooks";
import type { MercuryAccount, StatementHistoryResult } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { plural, statementLoadGroups } from "./reconcileText";

/** Where each setup step stands, from the stored Mercury accounts (no call to Mercury). */
function setupState(accounts: MercuryAccount[]) {
  const active = accounts.filter((a) => !a.ignored);
  const mapped = active.filter((a) => a.mapping !== null);
  return {
    refreshed: accounts.length > 0,
    toMap: active.filter((a) => a.mapping === null).length,
    signsToCheck: mapped.filter((a) => a.cardSign === null),
    loadable: mapped.some((a) => a.cardSign !== null),
  };
}

interface Step {
  label: string;
  status: string;
  action?: ReactNode;
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="mb-recon__steps" aria-label="Steps to load statements from Mercury">
      {steps.map((s) => (
        <li key={s.label}>
          <span className="mb-recon__step-label">{s.label}</span>
          <span className="mb-recon__step-status">{` — ${s.status}`}</span>
          {s.action ? <span className="mb-recon__step-action">{s.action}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** A labelled list of account names, or nothing when empty. */
function NameList({ label, names, after }: { label: string; names: string[]; after: string }) {
  const id = useId();
  if (names.length === 0) return null;
  return (
    <div className="mb-recon__group">
      <p id={id}>{label}</p>
      <ul aria-labelledby={id}>
        {names.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p className="mb-recon__detail">{after}</p>
    </div>
  );
}

/** What the load stored, and which accounts it skipped and why, in plain words. */
function LoadResult({ result, accounts }: { result: StatementHistoryResult; accounts: MercuryAccount[] }) {
  const groups = statementLoadGroups(result, accounts);
  return (
    <div role="status" aria-label="What the load did" className="mb-recon__result">
      <p>{`Stored ${plural(result.statements, "statement")} from Mercury.`}</p>
      <NameList
        label="Active in Mercury, not mapped yet"
        names={groups.needsMapping}
        after="Map them in Settings, then load again."
      />
      <NameList
        label="Closed, or no Mercury account to map"
        names={groups.closed}
        after="Mercury has no statements to give for these. Type a statement balance for their months if you have one."
      />
      <NameList
        label="Sign not checked yet"
        names={groups.signUnconfirmed}
        after="Check their signs above, then load again."
      />
    </div>
  );
}

type SetupState = ReturnType<typeof setupState>;

/** Each step's state in words: done, waiting for an earlier step, or what is left. */
function stepStatus(state: SetupState) {
  const toCheck = state.signsToCheck.length;
  let map = `${plural(state.toMap, "account")} to map`;
  if (!state.refreshed) map = "Waiting for step 1";
  else if (state.toMap === 0) map = "Done";
  let signs = `${plural(toCheck, "account")} to check`;
  if (toCheck === 0) signs = state.loadable ? "Done" : "Waiting for step 2";
  return {
    refresh: state.refreshed ? "Done" : "To do",
    map,
    signs,
    load: state.loadable ? "Ready" : "Waiting for steps 1–3",
  };
}

/** The four steps, in order, with each one's state in words and the button or link that does it. */
function useSteps(accounts: MercuryAccount[], onError: (m: string) => void): Step[] {
  const refresh = useRefreshMercuryAccounts();
  const detect = useDetectMercurySign();
  const state = setupState(accounts);
  const status = stepStatus(state);
  const checkSigns = async () => {
    for (const a of state.signsToCheck) {
      await detect.mutateAsync({ mercuryAccountId: a.mercuryAccountId }).catch((e: Error) => onError(e.message));
    }
  };
  const refreshButton = (
    <Button
      size="sm"
      disabled={refresh.isPending}
      onClick={() => refresh.mutate(undefined, { onError: (e) => onError(e.message) })}
    >
      {refresh.isPending ? "Refreshing…" : "Refresh accounts"}
    </Button>
  );
  const signsButton = (
    <Button size="sm" disabled={detect.isPending} onClick={() => void checkSigns()}>
      {detect.isPending ? "Checking…" : "Check signs"}
    </Button>
  );
  return [
    { label: "1. Refresh accounts from Mercury", status: status.refresh, action: refreshButton },
    {
      label: "2. Map each Mercury account to an account in the books",
      status: status.map,
      action: state.toMap > 0 ? <Link to="/settings">Map accounts in Settings</Link> : undefined,
    },
    {
      label: "3. Check each mapped account's amount sign",
      status: status.signs,
      action: state.signsToCheck.length > 0 ? signsButton : undefined,
    },
    { label: "4. Load statements", status: status.load },
  ];
}

/**
 * "Load statements from Mercury": the setup it needs on a fresh connection (refresh accounts → map → check signs),
 * then the load and what it did. Every button reads Mercury only when pressed; nothing here calls Mercury on its own.
 */
export function MercuryStatements() {
  const accounts = useMercuryAccounts().data ?? [];
  const load = useLoadMercuryStatements();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StatementHistoryResult | null>(null);
  const steps = useSteps(accounts, setError);
  const titleId = useId();
  const run = () => {
    setError(null);
    load.mutate(undefined, { onSuccess: setResult, onError: (e) => setError(e.message) });
  };
  return (
    <section className="mb-recon__mercury" aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-section-title">
        Statements from Mercury
      </h2>
      <Steps steps={steps} />
      <div className="mb-recon__actions">
        <Button disabled={!setupState(accounts).loadable || load.isPending} onClick={run}>
          {load.isPending ? "Loading statements…" : "Load statements from Mercury"}
        </Button>
      </div>
      <ErrorAlert message={error} />
      {result ? <LoadResult result={result} accounts={accounts} /> : null}
    </section>
  );
}
