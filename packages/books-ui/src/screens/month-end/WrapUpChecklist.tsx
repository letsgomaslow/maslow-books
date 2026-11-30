import { useId } from "react";
import { Link } from "react-router";
import { useChecklist } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ChecklistItem, IsoDate } from "../../api/types";
import { Checklist, type CoachChecklistItem } from "../../components/coach/Checklist";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { dollars } from "../../format/money";
import { countText, generalLedgerLink, itemLink, windowStart } from "../settings/CloseDialog";

interface Window {
  from: IsoDate;
  to: IsoDate;
}

/** The fix for a failing check: where it is fixed, filtered to the window being locked. */
function fixFor(item: ChecklistItem, { from, to }: Window): { to: string; label: string } {
  return item.key === "uncategorized" ? generalLedgerLink(item, from, to) : itemLink(item, from, to);
}

/** One close check as a checklist row: passed is done, blocking and failing needs you, shown-only and failing is not yet. */
function rowFor(item: ChecklistItem, window: Window): CoachChecklistItem {
  if (item.ok) return { id: item.key, state: "done", title: item.label };
  const link = fixFor(item, window);
  const amount = item.amountCents !== null && item.count > 0 ? ` · ${dollars(item.amountCents)}` : "";
  const note = item.blocks ? "" : " · Doesn't block locking";
  return {
    id: item.key,
    state: item.blocks ? "needsYou" : "notYet",
    title: item.label,
    detail: (
      <>
        {`${countText(item)}${amount}${note} `}
        <Link to={link.to}>{link.label}</Link>
      </>
    ),
  };
}

/** Step 1, "Check against the bank" (spec §5.1): the bank-match check, always a way into Reconciliation. */
function bankRow(item: ChecklistItem | undefined): CoachChecklistItem {
  const title = <Link to="/reconciliation">Check against the bank</Link>;
  if (!item) return { id: "bankMatch", state: "notYet", title };
  if (item.ok) return { id: "bankMatch", state: "done", title };
  return { id: "bankMatch", state: "needsYou", title, detail: countText(item) };
}

/**
 * The checks before locking `to`, from the checklist the Lock dialog loads too (same query, so no extra read when it
 * opens). Mapped to the Coach checklist: passed is done, failing is needs you with its fix link, and the one check
 * that never blocks is not yet. The bank check leads.
 */
export function WrapUpChecklist({ to, month }: { to: IsoDate; month: string }) {
  const headingId = useId();
  const { company } = useCompany();
  const query = useChecklist(to);
  const data = query.data?.date === to ? query.data : undefined;
  const load = loadState({ data, error: query.error });
  const from = windowStart(data?.currentCloseDate ?? company?.closeDate ?? null, company?.booksStartDate, to);
  const window = { from, to };
  const items = data
    ? [
        bankRow(data.items.find((i) => i.key === "bankMatch")),
        ...data.items.filter((i) => i.key !== "bankMatch").map((i) => rowFor(i, window)),
      ]
    : [];
  return (
    <section className="mb-settings__section" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        {`Before you lock ${month}`}
      </h2>
      {load.kind === "failed" ? <ErrorAlert message={`Could not load the checklist: ${load.error.message}`} /> : null}
      {!data && load.kind !== "failed" ? <p className="mb-report__loading">Checking…</p> : null}
      {data ? <Checklist items={items} /> : null}
    </section>
  );
}
