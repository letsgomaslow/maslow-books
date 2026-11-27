import { useState } from "react";
import {
  useImportMercuryToken,
  useMercuryConnection,
  useRemoveMercuryToken,
  useTestMercuryConnection,
} from "../../../api/hooks";
import type { MercuryConnection, MercurySyncResult } from "../../../api/types";
import { Button } from "../../../components/Button";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { useToast } from "../../../components/Toast";
import { useHashTarget } from "../../../components/useHashTarget";
import { AutoCategorizeSwitch } from "../ai/AutoCategorizeSwitch";
import { Section } from "../Section";
import { AccountMapping } from "./AccountMapping";
import { SyncStatus } from "./SyncStatus";
import { FirstSyncSummary, maskedToken, TokenDialog, useFirstSync } from "./TokenDialog";

/** The connection in one line of text. */
export function connectionText(c: MercuryConnection): string {
  if (!c.connected || !c.tokenLast4) return "Not connected";
  const token = `token ${maskedToken(c.tokenLast4)}`;
  if (c.org) return `Connected to ${c.org.name} · ${token}`;
  return `Token saved · ${token}`;
}

function EnvImportAdvice() {
  return (
    <p className="mb-settings__text" role="status">
      Token saved to your Mac's Keychain. After the Dec 28 export run, delete <code>maslow-books/.env.local</code> (the
      export script still reads it until then).
    </p>
  );
}

function ConnectionStatus({ connection }: { connection: MercuryConnection }) {
  return (
    <>
      <p>{connectionText(connection)}</p>
      {connection.statusMessage ? <p className="mb-report__error">{connection.statusMessage}</p> : null}
    </>
  );
}

/**
 * Settings → Mercury connection (working businesses only): the token, kept in the Keychain (saving one starts the
 * first sync, and says what it brought), account mapping, the last sync and the AI switch. Home's "Replace token"
 * links here (`#mercury`).
 */
export function MercurySection() {
  const connection = useMercuryConnection();
  const importToken = useImportMercuryToken();
  const remove = useRemoveMercuryToken();
  const test = useTestMercuryConnection();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [imported, setImported] = useState(false);
  const [firstSync, setFirstSync] = useState<MercurySyncResult | null>(null);
  const startSync = useFirstSync(setFirstSync);
  const c = connection.data;
  const runImport = async () => {
    const saved = await importToken.mutateAsync(undefined).catch(() => null);
    if (!saved) return;
    setImported(true);
    startSync();
  };
  const failure = connection.error ?? importToken.error ?? remove.error ?? test.error;
  useHashTarget("mercury", c !== undefined);
  return (
    <Section title="Mercury connection" id="mercury" level={3}>
      {c ? <ConnectionStatus connection={c} /> : <p className="mb-report__loading">Loading the connection…</p>}
      {imported ? <EnvImportAdvice /> : null}
      {firstSync && c?.connected ? <FirstSyncSummary result={firstSync} /> : null}
      <ErrorAlert message={failure ? `Mercury connection: ${failure.message}` : null} />
      {c ? (
        <div className="mb-settings__actions">
          <Button onClick={() => setAdding(true)}>{c.connected ? "Replace token" : "Add token"}</Button>
          {c.envFileExists ? (
            <Button disabled={importToken.isPending} onClick={() => void runImport()}>
              Import token from .env.local
            </Button>
          ) : null}
          {c.connected ? (
            <Button disabled={test.isPending} onClick={() => test.mutate(undefined)}>
              {test.isPending ? "Testing…" : "Test connection"}
            </Button>
          ) : null}
          {c.connected ? (
            <Button disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
              Remove token
            </Button>
          ) : null}
        </div>
      ) : null}
      {c?.connected ? <AccountMapping /> : null}
      {c?.connected ? <SyncStatus /> : null}
      {c?.connected ? <AutoCategorizeSwitch /> : null}
      {adding ? (
        <TokenDialog
          onClose={() => setAdding(false)}
          onSaved={(last4) => toast.show(`Token saved · ${maskedToken(last4)}`, { tone: "success" })}
          onSynced={setFirstSync}
        />
      ) : null}
    </Section>
  );
}
