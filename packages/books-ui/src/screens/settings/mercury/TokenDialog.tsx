import { type FormEvent, useId, useState } from "react";
import { useNavigate } from "react-router";
import { isSyncAlreadyRunning, useSaveMercuryToken, useSyncMercury } from "../../../api/hooks";
import type { MercurySyncResult } from "../../../api/types";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { useToast } from "../../../components/Toast";
import { plural } from "../../reconciliation/reconcileText";
import { TokenSteps } from "./TokenSteps";

export const maskedToken = (last4: string): string => `••••${last4}`;

/** `Connected. 2 accounts, 14 transactions waiting for your OK.`: what the first sync after a saved token brought. */
export function firstSyncText(r: MercurySyncResult): string {
  const waiting = r.accounts.reduce((n, a) => n + a.posted + a.needsReview, 0);
  return `Connected. ${plural(r.accounts.length, "account")}, ${plural(waiting, "transaction")} waiting for your OK.`;
}

/**
 * What the first sync brought, once it ends well (a stopped one shows in the header and in Needs you), with "See what
 * needs you" when `seeLink` (Settings; onboarding goes on to Finish setup instead).
 */
export function FirstSyncSummary({ result, seeLink = true }: { result: MercurySyncResult; seeLink?: boolean }) {
  const navigate = useNavigate();
  if (!result.ok) return null;
  return (
    <>
      <p role="status">{firstSyncText(result)}</p>
      {seeLink ? (
        <div className="mb-settings__actions">
          <Button variant="primary" onClick={() => navigate("/questions")}>
            See what needs you
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * The first sync, started as soon as a token is saved, whichever way it was saved (spec §5.1: the dialog, or the
 * .env.local import). A caller may be gone by the time it ends (the dialog closes), so `onSynced` hears how it went;
 * a failure is a toast.
 */
export function useFirstSync(onSynced: ((r: MercurySyncResult) => void) | undefined) {
  const sync = useSyncMercury();
  const toast = useToast();
  return () => {
    sync.mutateAsync(undefined).then(
      (r) => onSynced?.(r),
      (e: unknown) => {
        // A run already going (the schedule's) is followed in the header (#70), never an error.
        if (isSyncAlreadyRunning(e)) return;
        toast.show(`Could not sync: ${e instanceof Error ? e.message : "Unknown error"}`, { tone: "error" });
      },
    );
  };
}

interface TokenDialogProps {
  onClose: () => void;
  onSaved: (last4: string) => void;
  /** How the first sync, started once the token is saved, went. */
  onSynced?: (result: MercurySyncResult) => void;
}

/**
 * Paste a Mercury token. The field is a password field that never starts filled in; the token goes to the server
 * once and only its last 4 come back. Once saved, the first sync starts.
 */
export function TokenDialog({ onClose, onSaved, onSynced }: TokenDialogProps) {
  const [token, setToken] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const save = useSaveMercuryToken();
  const startSync = useFirstSync(onSynced);
  const id = useId();
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (token.trim() === "") return;
    setFailure(null);
    const saved = await save.mutateAsync({ token }).catch((err: unknown) => {
      setFailure(err instanceof Error ? err.message : "Unknown error");
      return null;
    });
    // The mutation's variables hold the token: clear them (and the input) whether it saved or not.
    save.reset();
    setToken("");
    if (!saved?.tokenLast4) return;
    onSaved(saved.tokenLast4);
    startSync();
    onClose();
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={save.isPending || token.trim() === ""} onClick={() => void submit()}>
        {save.isPending ? "Saving…" : "Save token"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} title="Connect Mercury" footer={footer}>
      <TokenSteps />
      <form onSubmit={(e) => void submit(e)}>
        <div className="mb-field">
          <label htmlFor={id} className="mb-field__label">
            Mercury API token
          </label>
          <input
            id={id}
            className="mb-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            data-autofocus
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
        <ErrorAlert message={failure ? `Could not save the token: ${failure}` : null} />
      </form>
    </Dialog>
  );
}
