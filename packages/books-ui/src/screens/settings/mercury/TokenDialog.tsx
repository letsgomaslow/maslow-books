import { type FormEvent, useId, useState } from "react";
import { useSaveMercuryToken } from "../../../api/hooks";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { TokenSteps } from "./TokenSteps";

export const maskedToken = (last4: string): string => `••••${last4}`;

/**
 * Paste a Mercury token. The field is a password field that never starts filled in; the token goes to the server
 * once and only its last 4 come back.
 */
export function TokenDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (last4: string) => void }) {
  const [token, setToken] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const save = useSaveMercuryToken();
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
