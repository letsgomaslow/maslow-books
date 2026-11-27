import { type FormEvent, useId, useState } from "react";
import { useSetImportBalances } from "../../api/hooks";
import type { BatchReview } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { addDays, formatDate } from "../../format/date";
import { formatCents, parseDecimalCents, toBigCents } from "../../format/money";
import { StartingBalanceFixOffer } from "../accounts/StartingBalanceFixOffer";
import { TextField } from "../chart/fields";
import { AiOfferAction } from "./AiOfferAction";

const abs = (c: bigint): bigint => (c < 0n ? -c : c);
/** `Jan 31`. */
const shortDate = (iso: string): string => formatDate(iso, "long").replace(/, \d{4}$/, "");

/** "Beginning 1,000.00 + transactions 209.75 = 1,209.75 · Statement ending 1,209.75 · " (card: amounts owed). */
function equation(r: BatchReview): string {
  const { beginningCents, endingCents } = r.balances;
  const { expectedEndingCents } = r.tieOut;
  if (beginningCents === null || endingCents === null || expectedEndingCents === null) return "";
  const net = toBigCents(expectedEndingCents) - toBigCents(beginningCents);
  const card = r.batch.statementKind === "card";
  const start = card ? "Owed at start" : "Beginning";
  const end = card ? "Statement says owed" : "Statement ending";
  return `${start} ${formatCents(beginningCents)} ${net < 0n ? "−" : "+"} transactions ${formatCents(abs(net))} = ${formatCents(expectedEndingCents)} · ${end} ${formatCents(endingCents)} · `;
}

/** "✗ Off by 5.00 — first difference at row 12 (02/14/2026)". */
function offBy(r: BatchReview): string {
  const diff = abs(toBigCents(r.tieOut.differenceCents ?? "0"));
  const brk = r.tieOut.firstBreak;
  if (!brk) return `✗ Off by ${formatCents(diff)}`;
  const at = r.rows.find((row) => row.index === brk.index);
  const date = at ? ` (${formatDate(at.date, "grid")})` : "";
  return `✗ Off by ${formatCents(diff)} — first difference at row ${brk.index + 1}${date}`;
}

/** "Your books show 0.00 on Feb 28; this statement starts at 1,000.00" (card: amounts owed); null with no gap. */
function gapText(r: BatchReview): string | null {
  const { periodStart, beginningCents } = r.balances;
  if (r.continuity.status !== "gap" || periodStart === null || beginningCents === null) return null;
  const owed = r.batch.statementKind === "card" ? " owed" : "";
  const day = shortDate(addDays(periodStart, -1));
  return `Your books show ${formatCents(r.continuity.ledgerBalanceCents)}${owed} on ${day}; this statement starts at ${formatCents(beginningCents)}${owed}`;
}

/** Whether the statement starts where the books leave off, on every import; nothing when there's nothing to compare. */
function ContinuityLine({ review, editable }: { review: BatchReview; editable: boolean }) {
  if (review.continuity.status === "connected") return <p className="mb-muted">Starts where your books leave off</p>;
  const gap = gapText(review);
  if (gap === null) return null;
  const fix = editable ? review.startingBalanceFix : null;
  return (
    <>
      <p className="mb-report__warning">{gap}</p>
      {fix ? <StartingBalanceFixOffer fix={fix} explain={false} /> : null}
      {fix && fix.lockedThrough === null ? (
        <p className="mb-muted">You can change it later under Accounts → Edit.</p>
      ) : null}
    </>
  );
}

const asTyped = (c: string | null): string => (c === null ? "" : formatCents(c));

/** The statement's beginning and ending balances, typed by the user when the file lacks them or disagrees. */
function BalancesForm({ review }: { review: BatchReview }) {
  const save = useSetImportBalances();
  const card = review.batch.statementKind === "card";
  const [beginning, setBeginning] = useState(asTyped(review.balances.beginningCents));
  const [ending, setEnding] = useState(asTyped(review.balances.endingCents));
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const b = parseDecimalCents(beginning);
    const en = parseDecimalCents(ending);
    if (b === null || en === null) return setProblem("Enter both balances, e.g. 1,234.56");
    setProblem(null);
    save.mutate({ batchId: review.batch.id, patch: { beginningCents: b.toString(), endingCents: en.toString() } });
  };
  return (
    <form className="mb-import__balances" onSubmit={submit} aria-label="Statement balances">
      <TextField
        label={card ? "Amount owed at the start" : "Statement beginning balance"}
        value={beginning}
        disabled={save.isPending}
        onChange={setBeginning}
      />
      <TextField
        label={card ? "Amount owed at the end" : "Statement ending balance"}
        value={ending}
        disabled={save.isPending}
        problem={problem}
        onChange={setEnding}
      />
      <ErrorAlert message={save.error ? `Could not save the balances: ${save.error.message}` : null} />
      <Button type="submit" disabled={save.isPending}>
        Save balances
      </Button>
    </form>
  );
}

function statusLine(r: BatchReview) {
  switch (r.tieOut.status) {
    case "tiesOut":
      return (
        <p>
          {equation(r)}
          <strong className="mb-import__ok">✓ Matches your statement</strong>
        </p>
      );
    case "difference":
      return (
        <p>
          <strong className="mb-import__bad">{offBy(r)}</strong>
        </p>
      );
    case "needsBalances":
      return <p>Enter the statement's beginning and ending balances to check it.</p>;
    case "notVerifiable":
      return <p>No statement covers these transactions yet; the next statement checks them.</p>;
  }
}

/**
 * The accuracy gate, top of the review: the tie-out in words, the continuity line with the engine's starting-balance
 * offer under a gap, and balances to fix.
 */
export function TieOutPanel({ review, editable }: { review: BatchReview; editable: boolean }) {
  const headingId = useId();
  const status = review.tieOut.status;
  const fixable = editable && review.parse.ok && (status === "difference" || status === "needsBalances");
  return (
    <section className="mb-import__panel" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        Matches your statement
      </h2>
      {statusLine(review)}
      <ContinuityLine review={review} editable={editable} />
      {fixable ? (
        <BalancesForm key={`${review.balances.beginningCents}:${review.balances.endingCents}`} review={review} />
      ) : null}
      {editable && review.parse.ok && review.aiOffer ? <AiOfferAction review={review} /> : null}
    </section>
  );
}
