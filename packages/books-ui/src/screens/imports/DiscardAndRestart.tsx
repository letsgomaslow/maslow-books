import { useNavigate } from "react-router";
import { ApiError } from "../../api/client";
import { useDiscardImport } from "../../api/hooks";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";

/** A new reading was refused because the owner has already worked on this import (`REMAP_WOULD_DROP_WORK`). */
export const isRemapRefusal = (e: unknown): boolean => e instanceof ApiError && e.code === "REMAP_WOULD_DROP_WORK";

/** "Discard this import and upload again": drops the staged import and goes back to the chooser. */
export function DiscardAndRestart({ batchId }: { batchId: string }) {
  const discard = useDiscardImport();
  const navigate = useNavigate();
  const run = async () => {
    const done = await discard.mutateAsync({ batchId }).then(
      () => true,
      () => false,
    );
    if (done) navigate("/import");
  };
  return (
    <div className="mb-settings__actions">
      <Button onClick={() => void run()} disabled={discard.isPending}>
        Discard this import and upload again
      </Button>
      <ErrorAlert message={discard.error ? `Could not discard: ${discard.error.message}` : null} />
    </div>
  );
}
