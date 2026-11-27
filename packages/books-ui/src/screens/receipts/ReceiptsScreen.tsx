import { useNavigate, useSearchParams } from "react-router";
import { useReceipts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ReceiptStatus } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { ReceiptCard } from "./ReceiptCard";

const TABS: { id: ReceiptStatus; label: string; empty: string }[] = [
  { id: "needsReview", label: "Needs a match", empty: "No receipts are waiting for a match." },
  { id: "matched", label: "Matched", empty: "No receipts are matched yet." },
  { id: "dismissed", label: "Dismissed", empty: "No receipts are dismissed." },
];

function ReceiptList({ status }: { status: ReceiptStatus }) {
  const receipts = useReceipts(status);
  const empty = TABS.find((t) => t.id === status)?.empty ?? "";
  if (receipts.isPending) return <p className="mb-muted">Loading receipts…</p>;
  if (receipts.error) return <ErrorAlert message={`Could not load receipts: ${receipts.error.message}`} />;
  if (receipts.data.length === 0) return <EmptyState title={empty} />;
  return (
    <div className="mb-receipts__list">
      {receipts.data.map((r) => (
        <ReceiptCard key={r.id} receipt={r} />
      ))}
    </div>
  );
}

/** `/receipts`: the inbox. Tabs Needs a match / Matched / Dismissed (in `?status=`), one card per receipt. */
export function ReceiptsScreen() {
  const { readOnly } = useCompany();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = TABS.find((t) => t.id === params.get("status"))?.id ?? "needsReview";
  const waiting = useReceipts("needsReview").data?.length;
  const select = (id: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("status", id);
        return next;
      },
      { replace: true },
    );
  return (
    <div className="mb-receipts">
      <PageHeader
        title="Receipts"
        subtitle="Attach receipts to transactions so your CPA has the proof."
        actions={
          readOnly ? null : (
            <Button variant="primary" onClick={() => navigate("/receipts/upload")}>
              Upload receipts
            </Button>
          )
        }
      />
      <Tabs
        label="Receipts by status"
        value={status}
        onChange={select}
        tabs={TABS.map((t) => ({
          id: t.id,
          label: t.label,
          count: t.id === "needsReview" ? waiting : undefined,
          content: t.id === status ? <ReceiptList status={t.id} /> : undefined,
        }))}
      />
    </div>
  );
}
