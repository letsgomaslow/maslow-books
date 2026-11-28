import { useId, useState } from "react";
import {
  useApplyReceiptCategory,
  useAttachReceipt,
  useDetachReceipt,
  useFileUrl,
  useReceipt,
  useReceipts,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryAttachment, EntryDetail } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { useFailureToast } from "../../components/Toast";
import { formatDate, todayIso } from "../../format/date";
import { formatCents } from "../../format/money";
import type { PlainErrorContext } from "../../format/plainError";
import { monthName } from "../home/needsYouText";

/** Runs a receipt write; a failure is a toast in plain words, with its fix (the entry stays as it was). */
function useRun() {
  const failed = useFailureToast();
  return (what: string, p: Promise<unknown>, ctx?: PlainErrorContext) =>
    void p.catch((e: unknown) => failed(what, e, ctx));
}

/** One attached file: a thumbnail link to it, Detach, and the receipt's suggested category on request. */
function Attachment({ a, detail }: { a: EntryAttachment; detail: EntryDetail }) {
  const { readOnly } = useCompany();
  const url = useFileUrl()(a.fileId);
  const receipt = useReceipt(a.receiptId).data;
  const detach = useDetachReceipt();
  const apply = useApplyReceiptCategory();
  const run = useRun();
  const suggested = receipt?.suggestedLedger ?? null;
  const canApply = suggested !== null && !detail.entry.locked && !readOnly;
  return (
    <li className="mb-entry-receipts__item">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="mb-entry-receipts__link">
          {a.mediaType.startsWith("image/") ? <img src={url} alt="" className="mb-entry-receipts__thumb" /> : null}
          <span>{a.fileName}</span>
        </a>
      ) : (
        <span>{a.fileName}</span>
      )}
      {canApply && a.receiptId ? (
        <Button
          size="sm"
          onClick={() =>
            run("change the category", apply.mutateAsync({ receiptId: a.receiptId ?? "" }), {
              month: monthName(detail.entry.date, todayIso()),
              correctEntryId: detail.entry.id,
            })
          }
        >
          {`Use suggested category: ${suggested.name}`}
        </Button>
      ) : null}
      {!readOnly && a.receiptId ? (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Detach ${a.fileName}`}
          onClick={() => run("detach", detach.mutateAsync({ receiptId: a.receiptId ?? "" }))}
        >
          Detach
        </Button>
      ) : null}
    </li>
  );
}

/** "Attach from inbox": the receipts waiting for a match, each attachable to this entry. */
function InboxPicker({ entryId, onClose }: { entryId: string; onClose: () => void }) {
  const waiting = useReceipts("needsReview");
  const attach = useAttachReceipt();
  const run = useRun();
  const rows = waiting.data ?? [];
  const label = (r: (typeof rows)[number]) =>
    [
      r.merchant ?? r.fileName,
      r.date ? formatDate(r.date, "short") : null,
      r.totalCents ? formatCents(r.totalCents) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Dialog open onClose={onClose} title="Attach a receipt" footer={<Button onClick={onClose}>Close</Button>}>
      {waiting.isPending ? <p className="mb-muted">Loading receipts…</p> : null}
      {!waiting.isPending && rows.length === 0 ? (
        <p className="mb-muted">No receipts are waiting for a match.</p>
      ) : null}
      <ul className="mb-receipt__candidates" aria-label="Receipts waiting for a match">
        {rows.map((r) => (
          <li key={r.id}>
            <span>{label(r)}</span>
            <Button
              size="sm"
              aria-label={`Attach ${label(r)}`}
              onClick={() => run("attach", attach.mutateAsync({ receiptId: r.id, entryId }).then(onClose))}
            >
              Attach
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** The entry panel's Receipts section (attachments are metadata: allowed on a closed-period entry too). */
export function EntryReceipts({ detail }: { detail: EntryDetail }) {
  const { readOnly } = useCompany();
  const headingId = useId();
  const [picking, setPicking] = useState(false);
  return (
    <section className="mb-entry-receipts" aria-labelledby={headingId}>
      <h3 id={headingId} className="mb-section-title">
        Receipts
      </h3>
      {detail.attachments.length === 0 ? <p className="mb-muted">No receipt attached.</p> : null}
      <ul className="mb-entry-receipts__list">
        {detail.attachments.map((a) => (
          <Attachment key={a.fileId} a={a} detail={detail} />
        ))}
      </ul>
      {readOnly ? null : (
        <Button size="sm" onClick={() => setPicking(true)}>
          Attach from inbox
        </Button>
      )}
      {picking ? <InboxPicker entryId={detail.entry.id} onClose={() => setPicking(false)} /> : null}
    </section>
  );
}
