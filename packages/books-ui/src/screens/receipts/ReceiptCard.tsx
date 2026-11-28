import { type FormEvent, useId, useState } from "react";
import { Link } from "react-router";
import {
  useApplyReceiptCategory,
  useAttachReceipt,
  useDetachReceipt,
  useDismissReceipt,
  useExtractReceipt,
  useFileUrl,
  useUpdateReceipt,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Receipt, ReceiptFieldsInput, ReceiptMatch } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { useFailureToast } from "../../components/Toast";
import { isIsoDate, todayIso } from "../../format/date";
import { formatCents, parseDecimalCents } from "../../format/money";
import type { PlainErrorContext } from "../../format/plainError";
import { monthName } from "../home/needsYouText";
import { MatchPicker } from "./MatchPicker";
import { matchLabel } from "./text";

const STATUS_LABEL: Record<Receipt["status"], string> = {
  extracting: "Reading",
  needsReview: "Needs a match",
  matched: "Matched",
  dismissed: "Dismissed",
};

/** The stored file: an image, or a PDF's first page through `<object>` (with a link when it can't be shown). */
export function ReceiptPreview({ receipt }: { receipt: Pick<Receipt, "fileId" | "fileName" | "mediaType"> }) {
  const url = useFileUrl()(receipt.fileId);
  if (!url) return null;
  if (receipt.mediaType === "application/pdf") {
    return (
      <object
        className="mb-receipt__preview"
        data={url}
        type="application/pdf"
        aria-label={`Receipt ${receipt.fileName}`}
      >
        <a href={url} target="_blank" rel="noreferrer">{`Open ${receipt.fileName}`}</a>
      </object>
    );
  }
  return <img className="mb-receipt__preview" src={url} alt={`Receipt ${receipt.fileName}`} />;
}

/** Runs a receipt write; a failure is a toast in plain words, with its fix (the card stays as it was). */
function useRun() {
  const failed = useFailureToast();
  return (what: string, p: Promise<unknown>, ctx?: PlainErrorContext) =>
    void p.catch((e: unknown) => failed(what, e, ctx));
}

/** The figures read from the receipt (or typed in), editable; saving matches it again. */
function ReceiptFields({ receipt, readOnly }: { receipt: Receipt; readOnly: boolean }) {
  const id = useId();
  const update = useUpdateReceipt();
  const run = useRun();
  const [merchant, setMerchant] = useState(receipt.merchant ?? "");
  const [date, setDate] = useState(receipt.date ?? "");
  const [total, setTotal] = useState(receipt.totalCents === null ? "" : formatCents(receipt.totalCents));
  const [tax, setTax] = useState(receipt.taxCents === null ? "" : formatCents(receipt.taxCents));
  const totalCents = parseDecimalCents(total);
  const taxCents = tax.trim() === "" ? null : parseDecimalCents(tax);
  const valid = isIsoDate(date) && totalCents !== null && totalCents > 0n && (tax.trim() === "" || taxCents !== null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || totalCents === null) return;
    const input: ReceiptFieldsInput = {
      merchant: merchant.trim(),
      date,
      totalCents: totalCents.toString(),
      taxCents: taxCents === null ? null : taxCents.toString(),
    };
    run("save the receipt", update.mutateAsync({ receiptId: receipt.id, input }));
  };
  const field = (key: string, label: string, value: string, set: (v: string) => void, hint?: string) => (
    <div className="mb-field">
      <label htmlFor={`${id}-${key}`} className="mb-field__label">
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        className="mb-input"
        value={value}
        placeholder={hint}
        disabled={readOnly}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );
  return (
    <form className="mb-receipt__fields" onSubmit={submit} aria-label="Receipt figures">
      {field("merchant", "Merchant", merchant, setMerchant)}
      {field("date", "Date", date, setDate, "YYYY-MM-DD")}
      {field("total", "Total", total, setTotal, "0.00")}
      {field("tax", "Tax", tax, setTax, "0.00")}
      {readOnly ? null : (
        <Button size="sm" type="submit" disabled={!valid || update.isPending}>
          {update.isPending ? "Saving…" : "Save and match"}
        </Button>
      )}
    </form>
  );
}

function Candidates({ receipt, readOnly }: { receipt: Receipt; readOnly: boolean }) {
  const attach = useAttachReceipt();
  const run = useRun();
  if (receipt.candidates.length === 0) return <p className="mb-muted">No transaction matches these figures yet.</p>;
  return (
    <ul className="mb-receipt__candidates" aria-label="Possible matches">
      {receipt.candidates.map((m: ReceiptMatch) => (
        <li key={m.entryId}>
          <span>{matchLabel(m)}</span>
          <span className="mb-muted">{` ${m.accountName} · ${Math.round(m.score * 100)}% match`}</span>
          {readOnly ? null : (
            <Button
              size="sm"
              aria-label={`Attach to ${matchLabel(m)}`}
              disabled={attach.isPending}
              onClick={() => run("attach", attach.mutateAsync({ receiptId: receipt.id, entryId: m.entryId }))}
            >
              Attach
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A matched receipt: its transaction, Detach, and the suggested category on request. A transaction in a locked month
 * can't change category, so it isn't offered (Detach is: attachments don't change the books).
 */
function Matched({ receipt, readOnly }: { receipt: Receipt; readOnly: boolean }) {
  const detach = useDetachReceipt();
  const apply = useApplyReceiptCategory();
  const run = useRun();
  const closeDate = useCompany().company?.closeDate ?? null;
  const entry = receipt.matchedEntry;
  if (!entry) return null;
  const locked = closeDate !== null && entry.date <= closeDate;
  const ctx = { month: monthName(entry.date, todayIso()), correctEntryId: entry.id };
  return (
    <div className="mb-receipt__matched">
      <p>
        {"Attached to "}
        <Link to={`/transactions?entry=${encodeURIComponent(entry.id)}`}>{matchLabel(entry)}</Link>
      </p>
      {readOnly ? null : (
        <div className="mb-receipt__actions">
          {receipt.suggestedLedger && !locked ? (
            <Button
              size="sm"
              onClick={() => run("change the category", apply.mutateAsync({ receiptId: receipt.id }), ctx)}
            >
              {`Use suggested category: ${receipt.suggestedLedger.name}`}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => run("detach", detach.mutateAsync({ receiptId: receipt.id }))}>
            Detach
          </Button>
        </div>
      )}
    </div>
  );
}

function WaitingActions({ receipt }: { receipt: Receipt }) {
  const dismiss = useDismissReceipt();
  const extract = useExtractReceipt();
  const run = useRun();
  const [finding, setFinding] = useState(false);
  return (
    <div className="mb-receipt__actions">
      <Button size="sm" onClick={() => setFinding(true)}>
        Find a transaction
      </Button>
      {receipt.extractedBy === null ? (
        <Button size="sm" onClick={() => run("read the receipt", extract.mutateAsync({ receiptId: receipt.id }))}>
          Read again
        </Button>
      ) : null}
      {receipt.status === "dismissed" ? null : (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => run("dismiss", dismiss.mutateAsync({ receiptId: receipt.id }))}
        >
          Dismiss
        </Button>
      )}
      {finding ? <MatchPicker receipt={receipt} onClose={() => setFinding(false)} /> : null}
    </div>
  );
}

/** One receipt in the inbox: the file, its figures, and what to do with it. Status is always text. */
export function ReceiptCard({ receipt }: { receipt: Receipt }) {
  const { readOnly } = useCompany();
  const headingId = useId();
  const title = receipt.merchant ?? receipt.fileName;
  const read = receipt.extractedBy === "ai" && receipt.providerLabel ? `Read by ${receipt.providerLabel}` : null;
  return (
    <article className="mb-receipt" aria-labelledby={headingId}>
      <ReceiptPreview receipt={receipt} />
      <div className="mb-receipt__body">
        <header className="mb-receipt__header">
          <h2 id={headingId} className="mb-section-title">
            {title}
          </h2>
          <Badge tone={receipt.status === "matched" ? "positive" : "neutral"}>{STATUS_LABEL[receipt.status]}</Badge>
        </header>
        {read ? <p className="mb-muted">{read}</p> : null}
        {receipt.extractionMessage ? <p className="mb-receipt__note">{receipt.extractionMessage}</p> : null}
        <ReceiptFields
          key={`${receipt.id}:${receipt.totalCents}:${receipt.date}`}
          receipt={receipt}
          readOnly={readOnly}
        />
        {receipt.status === "matched" ? (
          <Matched receipt={receipt} readOnly={readOnly} />
        ) : (
          <>
            <Candidates receipt={receipt} readOnly={readOnly} />
            {readOnly ? null : <WaitingActions receipt={receipt} />}
          </>
        )}
      </div>
    </article>
  );
}
