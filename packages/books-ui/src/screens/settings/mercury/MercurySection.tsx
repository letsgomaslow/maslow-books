import { useState } from "react";
import { ApiError } from "../../../api/client";
import {
  useImportMercuryToken,
  useMercuryConnection,
  useRemoveMercuryToken,
  useTestMercuryConnection,
} from "../../../api/hooks";
import type { MercuryConnection, MercurySyncResult } from "../../../api/types";
import { Button } from "../../../components/Button";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { screenError } from "../../../components/loadState";
import { useToast } from "../../../components/Toast";
import { useHashTarget } from "../../../components/useHashTarget";
import { BANK_CONNECTION_NAME } from "../../../format/bankName";
import { type PlainError, plainError } from "../../../format/plainError";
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

/** The plain words for a connection the bank refused or didn't answer, with the fix; null when it is fine. */
function connectionProblem(c: MercuryConnection, onReplaceToken: () => void): PlainError | null {
  if (c.status === "unauthorized" || c.status === "forbidden") {
    return plainError(new ApiError(401, "MERCURY_UNAUTHORIZED", c.statusMessage ?? ""), { onReplaceToken });
  }
  if (c.status === "unreachable") {
    const message = c.statusMessage ?? `${BANK_CONNECTION_NAME} didn't answer.`;
    return plainError(new ApiError(502, "MERCURY_UNREACHABLE", message));
  }
  return null;
}

/** The connection in a line, then what is wrong with it, or (right after "Test connection") that it worked. */
function ConnectionStatus({ connection, tested, onReplaceToken }: StatusProps) {
  const problem = connectionProblem(connection, onReplaceToken);
  return (
    <>
      <p>{connectionText(connection)}</p>
      <ErrorAlert message={problem?.message} fix={problem?.fix} />
      {tested && connection.status === "connected" ? (
        <p role="status">{`Connected. ${BANK_CONNECTION_NAME} answered.`}</p>
      ) : null}
      {!problem && connection.statusMessage ? <p className="mb-report__error">{connection.statusMessage}</p> : null}
    </>
  );
}

interface StatusProps {
  connection: MercuryConnection;
  /** "Test connection" has just answered for this connection. */
  tested: boolean;
  onReplaceToken: () => void;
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
  // What "Test connection" just found is what's shown, until a new token is being set.
  const c = test.data ?? connection.data;
  const openTokenDialog = () => {
    test.reset();
    setAdding(true);
  };
  const runImport = async () => {
    test.reset();
    const saved = await importToken.mutateAsync(undefined).catch(() => null);
    if (!saved) return;
    setImported(true);
    startSync();
  };
  const failure = screenError(connection) ?? importToken.error ?? remove.error ?? test.error;
  const failed = failure ? plainError(failure, { onReplaceToken: openTokenDialog }) : null;
  useHashTarget("mercury", c !== undefined);
  return (
    <Section title={`${BANK_CONNECTION_NAME} connection`} id="mercury" level={3}>
      {c ? (
        <ConnectionStatus connection={c} tested={test.data !== undefined} onReplaceToken={openTokenDialog} />
      ) : (
        <p className="mb-report__loading">Loading the connection…</p>
      )}
      {imported ? <EnvImportAdvice /> : null}
      {firstSync && c?.connected ? <FirstSyncSummary result={firstSync} /> : null}
      <ErrorAlert message={failed?.message} fix={failed?.fix} />
      {c ? (
        <div className="mb-settings__actions">
          <Button onClick={openTokenDialog}>{c.connected ? "Replace token" : "Add token"}</Button>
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
            <Button
              disabled={remove.isPending}
              onClick={() => {
                test.reset();
                remove.mutate(undefined);
              }}
            >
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
