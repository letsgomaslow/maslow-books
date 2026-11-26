import { type ReactNode, useId, useState } from "react";
import { Link } from "react-router";
import { useMercuryConnection, usePostedImports, useSourceAccounts, useSyncMercury } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ImportHistoryRow, ImportStatementKind, SourceAccount } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { AccountMapping } from "../settings/mercury/AccountMapping";
import { connectionText } from "../settings/mercury/MercurySection";
import { maskedToken, TokenDialog } from "../settings/mercury/TokenDialog";
import { StepFooter, StepHeading, useGoToStep } from "./parts";

interface DataCardProps {
  title: string;
  line: string;
  status?: string;
  /** The card's actions. */
  children: ReactNode;
  /** Shown under the actions (Mercury's account mapping and sync result). */
  more?: ReactNode;
}

function DataCard(props: DataCardProps) {
  const id = useId();
  return (
    <section className="mb-onboarding__card" aria-labelledby={id}>
      <h2 id={id} className="mb-section-title">
        {props.title}
      </h2>
      <p>{props.line}</p>
      {props.status ? <p className="mb-onboarding__status">{props.status}</p> : null}
      <div className="mb-settings__actions">{props.children}</div>
      {props.more}
    </section>
  );
}

/** How many statements of this kind are posted, as text. */
function importStatus(posted: ImportHistoryRow[], kind: ImportStatementKind): string {
  const n = posted.filter((b) => b.statementKind === kind).length;
  if (n === 0) return "Nothing imported yet";
  return n === 1 ? "1 statement imported" : `${n} statements imported`;
}

/** `/import` with the kind and the first account of that class chosen, and a way back here. */
function importPath(accounts: SourceAccount[], cls: "bank" | "card"): string {
  const first = accounts.find((a) => a.accountClass === cls && !a.archived);
  const params = new URLSearchParams({ kind: cls, setup: "1" });
  if (first) params.set("account", first.id);
  return `/import?${params.toString()}`;
}

/** Once connected: which account each Mercury account syncs into, and how the first sync went. */
function MercuryNext({ sync }: { sync: ReturnType<typeof useSyncMercury> }) {
  return (
    <>
      <AccountMapping />
      <ErrorAlert message={sync.error ? `Could not sync: ${sync.error.message}` : null} />
      {sync.isSuccess ? <p role="status">Synced. New transactions wait for your review.</p> : null}
    </>
  );
}

/**
 * Connect Mercury, offered and never assumed: the token steps (Settings' dialog), then account mapping, then a first
 * sync, each only when the user asks. A demo or the mirror is never offered it.
 */
function MercuryCard() {
  const { company, readOnly } = useCompany();
  const eligible = !readOnly && company?.isDemo === false;
  const connection = useMercuryConnection(eligible);
  const sync = useSyncMercury();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  if (!eligible) return null;
  const c = connection.data;
  return (
    <DataCard
      title="Connect Mercury"
      line="If you bank with Mercury, connect it to bring transactions in every day while Maslow Books is open."
      status={c ? connectionText(c) : undefined}
      more={c?.connected ? <MercuryNext sync={sync} /> : null}
    >
      {c?.connected ? (
        <Button disabled={sync.isPending} onClick={() => sync.mutate(undefined)}>
          {sync.isPending ? "Syncing…" : "Sync now"}
        </Button>
      ) : (
        <Button onClick={() => setAdding(true)}>Connect Mercury</Button>
      )}
      {adding ? (
        <TokenDialog
          onClose={() => setAdding(false)}
          onSaved={(last4) => toast.show(`Token saved · ${maskedToken(last4)}`, { tone: "success" })}
        />
      ) : null}
    </DataCard>
  );
}

/** Step 4: ways to bring transactions in; any, all or none (Finish setup is always there). */
export function StepBringData() {
  const accounts = useSourceAccounts().data ?? [];
  const posted = usePostedImports().data ?? [];
  const go = useGoToStep();
  return (
    <div className="mb-onboarding__form">
      <StepHeading
        title="Bring in your transactions"
        lead="Start with any of these, or come back later. Everything you bring in waits for your review."
      />
      <div className="mb-onboarding__cards">
        <DataCard
          title="Upload bank statements"
          line="CSV or PDF statements from checking, savings or cash accounts."
          status={importStatus(posted, "bank")}
        >
          <Link to={importPath(accounts, "bank")}>Upload a bank statement</Link>
        </DataCard>
        <DataCard
          title="Upload card statements"
          line="CSV or PDF statements from your business credit cards."
          status={importStatus(posted, "card")}
        >
          <Link to={importPath(accounts, "card")}>Upload a card statement</Link>
        </DataCard>
        <DataCard
          title="Add receipts"
          line="Photos or PDFs, matched to their transactions. Attaching never changes the books."
        >
          <Link to="/receipts/upload?setup=1">Add receipts</Link>
        </DataCard>
        <MercuryCard />
      </div>
      <StepFooter back="accounts">
        <Button variant="primary" onClick={() => go("done")}>
          Finish setup
        </Button>
      </StepFooter>
    </div>
  );
}
