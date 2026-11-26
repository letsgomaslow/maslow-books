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
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { plural, signOutcome, statementLoadGroups } from "./reconcileText";

/** Where each setup step stands, from the stored Mercury accounts (no call to Mercury). */
function setupState(accounts: MercuryAccount[]) {
  const active = accounts.filter((a) => !a.ignored);
  const mapped = active.filter((a) => a.mapping !== null);
  return {
    refreshed: accounts.length > 0,
    toMap: active.filter((a) => a.mapping === null).length,
    /** Mapped and never checked: "Check signs" runs for these only. */
    signsToCheck: mapped.filter((a) => a.syncState === "signUnchecked"),
    /** Checked, still no sign: pressing again changes nothing until the evidence does (`signOutcome`). */
    undecided: mapped.filter((a) => a.syncState === "paused"),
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
      <NameList
        label="Sign couldn't be confirmed"
        names={groups.signUndecided}
        after="Step 3 shows what each check found. Their statements load once a check confirms the sign."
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
  if (toCheck === 0 && state.undecided.length > 0) {
    signs = `Checked; ${plural(state.undecided.length, "account")} couldn't be confirmed (below)`;
  } else if (toCheck === 0) signs = state.loadable ? "Done" : "Waiting for step 2";
  return {
    refresh: state.refreshed ? "Done" : "To do",
    map,
    signs,
    load: state.loadable ? "Ready" : "Waiting for steps 1–3",
  };
}

/** The four steps, in order, with each one's state in words and the button or link that does it. */
function useSteps(accounts: MercuryAccount[], onError: (m: string) => void, onChecked: (ids: string[]) => void) {
  const refresh = useRefreshMercuryAccounts();
  const detect = useDetectMercurySign();
  const state = setupState(accounts);
  const status = stepStatus(state);
  const checkSigns = async () => {
    const failures: string[] = [];
    for (const a of state.signsToCheck) {
      await detect.mutateAsync({ mercuryAccountId: a.mercuryAccountId }).catch((e: Error) => failures.push(e.message));
    }
    onError(failures.join(" "));
    onChecked(state.signsToCheck.map((a) => a.mercuryAccountId));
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
 * What the sign checks found: each checked account whose sign is still unknown, with the engine's evidence and what
 * would let a later check decide; and each account checked here that came back confirmed.
 */
function SignOutcomes({ accounts, checked }: { accounts: MercuryAccount[]; checked: ReadonlySet<string> }) {
  const id = useId();
  const mapped = accounts.filter((a) => !a.ignored && a.mapping !== null);
  const confirmed = mapped.filter((a) => checked.has(a.mercuryAccountId) && a.syncState === "ready");
  const undecided = mapped.flatMap((a) => {
    const outcome = signOutcome(a);
    return outcome ? [{ account: a, outcome }] : [];
  });
  return (
    <>
      {confirmed.map((a) => (
        <p key={a.mercuryAccountId} className="mb-recon__detail">{`${a.name}: sign confirmed. ${a.statusText}`}</p>
      ))}
      {undecided.length > 0 ? (
        <div className="mb-recon__group">
          <p id={id}>Sign couldn't be confirmed</p>
          <ul aria-labelledby={id}>
            {undecided.map(({ account, outcome }) => (
              <li key={account.mercuryAccountId}>
                <p className="mb-recon__suspect-kind">{`${account.name}: ${outcome.headline}`}</p>
                {outcome.evidence.map((line) => (
                  <p key={line}>{line}</p>
                ))}
                <p className="mb-recon__detail">{outcome.next}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

/** The steps, the load and its result, once the stored Mercury accounts are known. */
function StatementSetup({ accounts }: { accounts: MercuryAccount[] }) {
  const load = useLoadMercuryStatements();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StatementHistoryResult | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const steps = useSteps(
    accounts,
    (m) => setError(m || null),
    (ids) => setChecked((prev) => new Set([...prev, ...ids])),
  );
  const run = () => {
    setError(null);
    load.mutate(undefined, { onSuccess: setResult, onError: (e) => setError(e.message) });
  };
  return (
    <>
      <Steps steps={steps} />
      <SignOutcomes accounts={accounts} checked={checked} />
      <div className="mb-recon__actions">
        <Button disabled={!setupState(accounts).loadable || load.isPending} onClick={run}>
          {load.isPending ? "Loading statements…" : "Load statements from Mercury"}
        </Button>
      </div>
      <ErrorAlert message={error} />
      {result ? <LoadResult result={result} accounts={accounts} /> : null}
    </>
  );
}

/**
 * "Load statements from Mercury": the setup it needs on a fresh connection (refresh accounts → map → check signs),
 * then the load and what it did. Every button reads Mercury only when pressed; nothing here calls Mercury on its own.
 * The stored accounts load first; a failure says so, with "Try again", rather than showing every step as to do.
 */
export function MercuryStatements() {
  const accounts = useMercuryAccounts();
  const failure = useLoadFailure([accounts]);
  const titleId = useId();
  return (
    <section className="mb-recon__mercury" aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-section-title">
        Statements from Mercury
      </h2>
      <LoadFailureAlert what="Could not load the Mercury accounts" failure={failure} />
      {failure ? null : accounts.data ? (
        <StatementSetup accounts={accounts.data} />
      ) : (
        <p className="mb-report__loading">Loading the Mercury accounts…</p>
      )}
    </section>
  );
}
