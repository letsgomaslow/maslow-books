import { type FormEvent, useId, useState } from "react";
import { useSetProviderKey } from "../../../api/hooks";
import type { AiProviderListing } from "../../../api/types";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { apiName, maskedKey } from "./ProviderRow";

/**
 * Paste an API key. The field is a password field that never starts filled in; the key goes to the server once (it
 * keeps it in the Keychain) and only its last 4 come back.
 */
export function KeyDialog(props: {
  provider: AiProviderListing;
  onClose: () => void;
  onSaved: (masked: string) => void;
}) {
  const { provider, onClose, onSaved } = props;
  const [key, setKey] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const save = useSetProviderKey();
  const id = useId();
  const name = apiName(provider);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const value = key.trim();
    if (value === "") return;
    setFailure(null);
    const saved = await save.mutateAsync({ providerId: provider.descriptor.id, key: value }).then(
      () => true,
      (err: unknown) => {
        setFailure(err instanceof Error ? err.message : "Unknown error");
        return false;
      },
    );
    // The mutation's variables hold the key: clear them (and the input) whether it saved or not.
    save.reset();
    setKey("");
    if (!saved) return;
    onSaved(maskedKey(value.slice(-4)));
    onClose();
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={save.isPending || key.trim() === ""} onClick={() => void submit()}>
        {save.isPending ? "Saving…" : "Save key"}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${provider.hasKey ? "Replace" : "Add"} ${name} key`}
      description={provider.descriptor.signInHint}
      footer={footer}
    >
      <form onSubmit={(e) => void submit(e)}>
        <div className="mb-field">
          <label htmlFor={id} className="mb-field__label">
            {name} key
          </label>
          <input
            id={id}
            className="mb-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            data-autofocus
            onChange={(e) => setKey(e.target.value)}
          />
          <p className="mb-field__hint">Kept in your Mac's Keychain. Only its last 4 characters are shown here.</p>
        </div>
        <ErrorAlert message={failure ? `Could not save the key: ${failure}` : null} />
      </form>
    </Dialog>
  );
}
