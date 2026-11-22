import { useState } from "react";
import { useArchiveLedger } from "../../api/hooks";
import type { LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { useToast } from "../../components/Toast";

export interface ArchiveLedgerButtonProps {
  ledger: LedgerNode;
  onArchived: () => void;
  onError: (message: string | null) => void;
}

/** Archive, after a confirmation; the server's refusal (balance, children, required) shows in the form. */
export function ArchiveLedgerButton({ ledger, onArchived, onError }: ArchiveLedgerButtonProps) {
  const archive = useArchiveLedger();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const label = `${ledger.sortCode} ${ledger.name}`;
  const run = async () => {
    onError(null);
    try {
      await archive.mutateAsync({ id: ledger.id });
    } catch (e) {
      setConfirming(false);
      onError(e instanceof Error ? e.message : String(e));
      return;
    }
    toast.show(`Archived ${label}`, { tone: "success" });
    onArchived();
  };
  const footer = (
    <>
      <Button onClick={() => setConfirming(false)}>Cancel</Button>
      <Button variant="primary" disabled={archive.isPending} onClick={() => void run()}>
        Archive
      </Button>
    </>
  );
  return (
    <>
      <Button variant="ghost" className="mb-form-actions__start" onClick={() => setConfirming(true)}>
        Archive
      </Button>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        size="sm"
        title={`Archive ${label}?`}
        description="It leaves the pickers; reports keep its history. Only accounts with a zero balance and no active sub-accounts can be archived."
        footer={footer}
      />
    </>
  );
}
