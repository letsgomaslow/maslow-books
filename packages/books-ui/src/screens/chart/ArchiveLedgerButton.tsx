import { useState } from "react";
import { useArchiveLedger } from "../../api/hooks";
import type { LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { useToast } from "../../components/Toast";

export interface ArchiveLedgerButtonProps {
  ledger: LedgerNode;
  /** Name the category by its code and name (accounting details on), else by its name. */
  showCode: boolean;
  onArchived: () => void;
  onError: (message: string | null) => void;
}

/** Archive, after a confirmation; the server's refusal (balance, children, required) shows in the form. */
export function ArchiveLedgerButton({ ledger, showCode, onArchived, onError }: ArchiveLedgerButtonProps) {
  const archive = useArchiveLedger();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const label = showCode ? `${ledger.sortCode} ${ledger.name}` : ledger.name;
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
        description="It leaves the pickers; reports keep its history. Only categories with a zero balance and no active sub-categories can be archived."
        footer={footer}
      />
    </>
  );
}
