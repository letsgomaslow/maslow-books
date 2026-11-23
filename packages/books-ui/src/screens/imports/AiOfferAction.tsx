import { Link } from "react-router";
import { useReadImportWithAi } from "../../api/hooks";
import type { BatchReview } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { DiscardAndRestart, isRemapRefusal } from "./DiscardAndRestart";

const SETTINGS = "Settings → AI providers";

/** The hint, with "Settings → AI providers" as a link to Settings. */
function Hint({ text }: { text: string }) {
  const at = text.indexOf(SETTINGS);
  if (at < 0) return <p className="mb-muted">{text}</p>;
  return (
    <p className="mb-muted">
      {text.slice(0, at)}
      <Link to="/settings">{SETTINGS}</Link>
      {text.slice(at + SETTINGS.length)}
    </p>
  );
}

/**
 * "Read with <provider label>" when the server offers it (the file is sent only on this click, ruling P17), else
 * the hint to turn a provider on. A failed reading that kept the old one shows as the review's note.
 */
export function AiOfferAction({ review }: { review: BatchReview }) {
  const read = useReadImportWithAi();
  const offer = review.aiOffer;
  if (!offer) return null;
  if ("reason" in offer) return <Hint text={offer.reason} />;
  return (
    <div className="mb-import__ai">
      <Button onClick={() => read.mutate({ batchId: review.batch.id })} disabled={read.isPending}>
        {read.isPending ? `Reading with ${offer.label}…` : `Read with ${offer.label}`}
      </Button>
      <ErrorAlert message={read.error ? read.error.message : null} />
      {isRemapRefusal(read.error) ? <DiscardAndRestart batchId={review.batch.id} /> : null}
    </div>
  );
}
