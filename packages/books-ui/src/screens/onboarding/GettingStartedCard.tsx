import { useId, useState } from "react";
import { Link } from "react-router";
import { useBusinessProfile, useRules, useSourceAccounts, useTransactions } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Button } from "../../components/Button";
import { useJustDone } from "../../components/coach/useJustDone";
import { missingBusinessDetails } from "../../format/businessDetails";

/** `localStorage` key, per business, holding `"1"` once its checklist is dismissed. */
export const gettingStartedKey = (companyId: string): string => `maslow-books.gettingStarted.dismissed.${companyId}`;

// Storage can be unavailable (private mode, blocked site data): the checklist then shows until dismissed this visit.
function readDismissed(companyId: string): boolean {
  try {
    return localStorage.getItem(gettingStartedKey(companyId)) === "1";
  } catch {
    return false;
  }
}
function storeDismissed(companyId: string): void {
  try {
    localStorage.setItem(gettingStartedKey(companyId), "1");
  } catch {
    // Ignored: see readDismissed.
  }
}

interface Item {
  label: string;
  done: boolean;
  to: string;
  action: string;
}

/**
 * The checklist from the books themselves (ruling G-3): any bank or card transaction counts as imported, whatever
 * brought it in (a statement, the Mercury sync or the export loader). Null until it all loads (or when any of it
 * fails: it's only a nudge).
 */
function useItems(): Item[] | null {
  const profile = useBusinessProfile();
  const accounts = useSourceAccounts();
  const any = useTransactions({ limit: 1 });
  const unreviewed = useTransactions({ review: "unreviewed", limit: 1 });
  const rules = useRules();
  if (!profile.data || !accounts.data || !any.data || !unreviewed.data || !rules.data) return null;
  const p = profile.data;
  const live = accounts.data.filter((a) => !a.archived);
  const imported = any.data.total > 0;
  return [
    {
      label: "Business details",
      // The rule Year end uses for "Business details: Done".
      done: missingBusinessDetails(p).length === 0,
      to: "/settings",
      action: "Add business details",
    },
    { label: "Accounts added", done: live.length > 0, to: "/accounts", action: "Add an account" },
    { label: "First statement imported", done: imported, to: "/import", action: "Import a statement" },
    {
      label: "Transactions reviewed",
      done: imported && unreviewed.data.total === 0,
      to: "/transactions?review=unreviewed",
      action: "Review transactions",
    },
    { label: "Rules created", done: rules.data.length > 0, to: "/rules", action: "Create a rule" },
  ];
}

function Checklist({ items }: { items: Item[] }) {
  const justDone = useJustDone(items.map((item) => ({ key: item.label, done: item.done })));
  return (
    <ul className="mb-getting-started__list">
      {items.map((item) => (
        <li
          key={item.label}
          className={item.done ? "is-done" : undefined}
          data-just-done={justDone.has(item.label) ? "" : undefined}
        >
          <span className="mb-getting-started__label">{item.label}</span>
          <span className="mb-getting-started__state">{item.done ? "Done" : "Not yet"}</span>
          {item.done ? null : <Link to={item.to}>{item.action}</Link>}
        </li>
      ))}
    </ul>
  );
}

/** Home's getting-started checklist, per business until dismissed; never on the read-only mirror. */
export function GettingStartedCard() {
  const { company, readOnly } = useCompany();
  const id = useId();
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const items = useItems();
  if (!company || readOnly || items === null) return null;
  if (dismissed[company.id] || readDismissed(company.id)) return null;
  const dismiss = () => {
    storeDismissed(company.id);
    setDismissed((d) => ({ ...d, [company.id]: true }));
  };
  const left = items.filter((i) => !i.done).length;
  return (
    <section className="mb-home-card mb-home-card--wide mb-getting-started" aria-labelledby={id}>
      <h2 id={id} className="mb-home-card__title">
        Getting started
      </h2>
      <p className="mb-muted">{left === 0 ? "All done." : `${left} of ${items.length} left`}</p>
      {company.onboardedAt === null ? <Link to="/onboarding">Finish setting up {company.name}</Link> : null}
      <Checklist items={items} />
      <Button size="sm" aria-label="Dismiss the getting started checklist" onClick={dismiss}>
        Dismiss
      </Button>
    </section>
  );
}
