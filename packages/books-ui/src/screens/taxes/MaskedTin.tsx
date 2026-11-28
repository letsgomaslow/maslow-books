import { useState } from "react";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";

export interface MaskedTinProps {
  /** `•••-••-1234` / `••-•••1234`, or null with no TIN on file. */
  masked: string | null;
  /** Asks the server for the full TIN (audited there); called each time the owner clicks Show TIN. */
  reveal: () => Promise<{ tin: string }>;
}

/**
 * A payee's TIN, masked. "Show TIN" fetches the full one into this component's state only (never a cache or the
 * URL); "Hide TIN" drops it, and so does unmounting (closing the panel).
 */
export function MaskedTin({ masked, reveal }: MaskedTinProps) {
  const [full, setFull] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (masked === null) return <p className="mb-field__hint">No tax ID on file.</p>;
  const show = () => {
    setError(null);
    setPending(true);
    reveal()
      .then((r) => setFull(r.tin))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not show the tax ID"))
      .finally(() => setPending(false));
  };
  return (
    <div className="mb-tin">
      <span className="mb-tin__value">{full ?? masked}</span>
      {full === null ? (
        <Button size="sm" onClick={show} disabled={pending}>
          {pending ? "Showing…" : "Show tax ID"}
        </Button>
      ) : (
        <Button size="sm" onClick={() => setFull(null)}>
          Hide tax ID
        </Button>
      )}
      <ErrorAlert message={error} />
    </div>
  );
}
