import { useId, useState } from "react";
import { Link } from "react-router";
import { useMercuryAttachments, useMercuryConnection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail, MercuryAttachment, MercuryAttachmentsResult } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { Icon } from "../../components/icons";
import { BANK_CONNECTION_NAME } from "../../format/bankName";

const KIND_LABELS: Record<MercuryAttachment["kind"], string> = {
  receipt: "Receipt",
  checkImage: "Check image",
  other: "File",
};

/** One file: `Open <fileName>`, in a new tab (the link is time-limited and never leaves this browser). */
function MercuryFile({ item }: { item: MercuryAttachment }) {
  return (
    <li className="mb-entry-receipts__item">
      {/* The name starts with the visible label, then says where it opens. */}
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mb-entry-receipts__link"
        aria-label={`Open ${item.fileName} (opens in a new tab)`}
      >
        {`Open ${item.fileName}`}
      </a>
      <span className="mb-muted">{KIND_LABELS[item.kind]}</span>
    </li>
  );
}

function MercuryFiles({ result }: { result: MercuryAttachmentsResult }) {
  if (result.status === "notConnected") {
    return <Link to="/settings">{`Connect ${BANK_CONNECTION_NAME} in Settings to see its receipts`}</Link>;
  }
  if (result.status !== "ok")
    return <p className="mb-muted">{`This transaction isn't from ${BANK_CONNECTION_NAME}.`}</p>;
  if (result.items.length === 0) return <p className="mb-muted">{`No receipts in ${BANK_CONNECTION_NAME}`}</p>;
  return (
    <ul className="mb-entry-receipts__list">
      {result.items.map((item, i) => (
        // Never the url: it is a signed link (P5-11), and a duplicate key's warning would print it to the console.
        // biome-ignore lint/suspicious/noArrayIndexKey: one fetched list, never reordered; file names can repeat
        <MercuryFile key={`${item.bankTransactionId}:${i}`} item={item} />
      ))}
    </ul>
  );
}

/**
 * "Receipts in {bank}": the files the bank holds for the entry's bank lines, read only once opened. Shown only while
 * the bank is connected (B9), and not without a bank line, nor on the mirror or a demo (neither can hold a token).
 * Mount it keyed by entry, so stepping to the next entry closes it (no bank call per step).
 */
export function MercuryReceipts({ detail }: { detail: EntryDetail }) {
  const { company, readOnly } = useCompany();
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const files = useMercuryAttachments(detail.entry.id, open);
  const eligible = !readOnly && company?.isDemo === false && detail.bankTransactions.length > 0;
  const connection = useMercuryConnection(eligible);
  if (!eligible || connection.data?.connected !== true) return null;
  return (
    <div className="mb-entry-receipts">
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        icon={<Icon name={open ? "chevronUp" : "chevronDown"} />}
        onClick={() => setOpen((o) => !o)}
      >
        {`Receipts in ${BANK_CONNECTION_NAME}`}
      </Button>
      {open ? (
        <div id={contentId} className="mb-entry-receipts__list">
          {files.isPending ? <p className="mb-muted">{`Loading receipts from ${BANK_CONNECTION_NAME}…`}</p> : null}
          <ErrorAlert message={files.error?.message} />
          {files.data ? <MercuryFiles result={files.data} /> : null}
        </div>
      ) : null}
    </div>
  );
}
