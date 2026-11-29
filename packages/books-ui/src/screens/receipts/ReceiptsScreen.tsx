import { useNavigate, useSearchParams } from "react-router";
import { useReceipts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ReceiptStatus } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { ReceiptCard } from "./ReceiptCard";

const TABS: { id: ReceiptStatus; label: string; empty: string }[] = [
  { id: "needsReview", label: "Needs a match", empty: "No receipts are waiting for a match." },
  { id: "matched", label: "Matched", empty: "No receipts are matched yet." },
  { id: "dismissed", label: "Dismissed", empty: "No receipts are dismissed." },
];

/** An empty tab: the inbox is empty altogether (say how to start), or only this tab is (say which). */
function EmptyReceipts({ status }: { status: ReceiptStatus }) {
  const readOnly = useCompany().readOnly;
  const others = TABS.filter((t) => t.id !== status).map((t) => t.id);
  const first = useReceipts(others[0] as ReceiptStatus);
  const second = useReceipts(others[1] as ReceiptStatus);
  const tabEmpty = TABS.find((t) => t.id === status)?.empty ?? "";
  const othersEmpty = first.data?.length === 0 && second.data?.length === 0;
  if (!othersEmpty) return <EmptyState message={tabEmpty} />;
  return (
    <EmptyState
      message="No receipts yet. Upload a photo or PDF and the app matches it to a transaction."
      action={readOnly ? undefined : { label: "Upload receipts", to: "/receipts/upload" }}
    />
  );
}

function ReceiptList({ status }: { status: ReceiptStatus }) {
  const receipts = useReceipts(status);
  const load = loadState(receipts);
  if (load.kind === "loading") return <p className="mb-muted">Loading receipts…</p>;
  if (load.kind === "failed") return <ErrorAlert message={`Could not load receipts: ${load.error.message}`} />;
  if (load.data.length === 0) return <EmptyReceipts status={status} />;
  return (
    <div className="mb-receipts__list">
      {load.data.map((r) => (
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
            <Button variant="primary" size="lg" onClick={() => navigate("/receipts/upload")}>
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
