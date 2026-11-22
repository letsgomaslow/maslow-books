import { type FormEvent, useState } from "react";
import { useRenameCompany } from "../../api/hooks";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { BusinessNameField, businessNameProblem } from "../../components/shell/CreateBusinessDialog";
import { useToast } from "../../components/Toast";

export interface RenameBusinessDialogProps {
  /** The name the field starts with: the legal name when the profile has one, else the current name. */
  initialName: string;
  onClose: () => void;
}

/** Renames the selected business (its display name in the switcher and titles); audited on the server. */
export function RenameBusinessDialog({ initialName, onClose }: RenameBusinessDialogProps) {
  const [name, setName] = useState(initialName);
  const [tried, setTried] = useState(false);
  const rename = useRenameCompany();
  const toast = useToast();
  const problem = businessNameProblem(name);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setTried(true);
    if (problem) return;
    const saved = await rename.mutateAsync({ name: name.trim() }).catch(() => null);
    if (!saved) return;
    toast.show(`Renamed to ${saved.name}`, { tone: "success" });
    onClose();
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={rename.isPending} onClick={() => void submit()}>
        {rename.isPending ? "Saving…" : "Save name"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="sm" title="Rename business" footer={footer}>
      <form onSubmit={(e) => void submit(e)}>
        <BusinessNameField value={name} onChange={setName} problem={tried ? problem : null} />
        <ErrorAlert message={rename.error ? `Could not rename the business: ${rename.error.message}` : null} />
      </form>
    </Dialog>
  );
}
