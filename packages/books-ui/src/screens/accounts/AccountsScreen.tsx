import { type ReactNode, useState } from "react";
import { useSourceAccounts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { SourceAccount } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { SidePanel } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { ImportHistory } from "../imports/ImportHistory";
import { AccountForm, KIND_LABELS } from "./AccountForm";

const CLASS_LABELS = { bank: "Bank account", card: "Credit card", loan: "Loan" } as const;

/** The user's word for the account when they gave one, else what its ledger says (Mercury accounts). */
export const accountType = (a: SourceAccount): string => (a.kind ? KIND_LABELS[a.kind] : CLASS_LABELS[a.accountClass]);

const lastImport = (a: SourceAccount): string =>
  a.lastImport ? formatDate(a.lastImport.date, "grid") : "No imports yet";

/** The accounts the books are kept for: type, institution, last 4, balance (statement terms) and last import. */
export function AccountsScreen() {
  const { readOnly } = useCompany();
  const accounts = useSourceAccounts();
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState<SourceAccount | null>(null);
  const add = readOnly ? null : (
    <Button variant="primary" onClick={() => setAdding(true)}>
      Add account
    </Button>
  );
  let body: ReactNode;
  if (accounts.error) body = <ErrorAlert message={`Could not load accounts: ${accounts.error.message}`} />;
  else if (!accounts.data) body = <p className="mb-report__loading">Loading accounts…</p>;
  else if (accounts.data.length === 0)
    body = (
      <EmptyState
        title="No accounts yet"
        description="Add the bank accounts, cards and loans you keep books for."
        action={readOnly ? null : <Button onClick={() => setAdding(true)}>Add account</Button>}
      />
    );
  else body = <AccountsTable rows={accounts.data} onHistory={setHistory} />;
  return (
    <div className="mb-report">
      <PageHeader title="Accounts" actions={add} />
      {body}
      <SidePanel open={adding} onClose={() => setAdding(false)} title="Add account" width={520}>
        <AccountForm onDone={() => setAdding(false)} />
      </SidePanel>
      <SidePanel
        open={history !== null}
        onClose={() => setHistory(null)}
        title="Import history"
        subtitle={history?.name}
      >
        {history ? <ImportHistory account={history} /> : null}
      </SidePanel>
    </div>
  );
}

const HEADERS = [
  ["Name", ""],
  ["Type", ""],
  ["Institution", ""],
  ["Account", ""],
  ["Balance", "mb-num"],
  ["Last import", ""],
  ["", ""],
] as const;

function AccountsTable({ rows, onHistory }: { rows: SourceAccount[]; onHistory: (a: SourceAccount) => void }) {
  return (
    <table className="mb-journal mb-accounts" aria-label="Accounts">
      <thead>
        <tr>
          {HEADERS.map(([label, className], i) => (
            <th key={label || i} scope="col" className={className}>
              {label || <span className="mb-sr-only">Actions</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id}>
            <th scope="row">
              {a.name}
              {a.archived ? <span className="mb-muted"> (archived)</span> : null}
            </th>
            <td>{accountType(a)}</td>
            <td>{a.institution ?? "—"}</td>
            <td className="mb-num">{a.last4 ? `••${a.last4}` : "—"}</td>
            <td className="mb-num">{formatCents(a.balanceCents)}</td>
            <td>{lastImport(a)}</td>
            <td>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Import history for ${a.name}`}
                onClick={() => onHistory(a)}
              >
                Import history
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
