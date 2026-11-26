import type { ReactNode } from "react";
import { useDiscardImport } from "../../api/hooks";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";

const DEFAULT_DESCRIPTION = "Nothing from this file is in your books. You can upload it again later.";

/**
 * "Discard {file}?": throws a waiting import away (`POST /imports/:batchId/discard`), says so in a toast, then
 * `onDiscarded`. The one confirm for every Discard; `description` replaces the default sentence where more must be said
 * (a Mercury sync, a correction already posted).
 */
export function DiscardFileDialog(props: {
  batchId: string;
  fileName: string;
  onClose: () => void;
  onDiscarded: () => void;
  description?: ReactNode;
}) {
  const { batchId, fileName, onClose, onDiscarded } = props;
  const discard = useDiscardImport();
  const toast = useToast();
  // The promise, not a per-call `onSuccess`: the refetched (discarded) review can unmount this dialog first.
  const run = () => {
    if (discard.isPending) return;
    void discard.mutateAsync({ batchId }).then(
      () => {
        toast.show(`Discarded ${fileName}.`, { tone: "success" });
        onDiscarded();
      },
      () => {},
    );
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Discard ${fileName}?`}
      description={props.description ?? DEFAULT_DESCRIPTION}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={run} aria-disabled={discard.isPending || undefined}>
            Discard
          </Button>
        </>
      }
    >
      <ErrorAlert message={discard.error ? `Could not discard: ${discard.error.message}` : null} />
    </Dialog>
  );
}
