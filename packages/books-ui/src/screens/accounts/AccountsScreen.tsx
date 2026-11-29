import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useSourceAccounts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { SourceAccount, SourceAccountKind } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { SidePanel } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { ImportHistory } from "../imports/ImportHistory";
import { AccountForm, accountType } from "./AccountForm";
import { EditAccountForm } from "./EditAccountForm";

export { accountType };

const lastImport = (a: SourceAccount): string =>
  a.lastImport ? formatDate(a.lastImport.date, "grid") : "No imports yet";

/** `?add=loan` (a cleanup task's "Add the loan"): the add form, open on that kind. */
const ADD_KINDS: readonly SourceAccountKind[] = ["loan"];

/**
 * The accounts the books are kept for: type, institution, last 4, balance (statement terms) and last import. Links
 * can open the add form on a kind (`?add=loan`) or one account's edit form (`?edit=<id>`, Home's "Archive it").
 */
export function AccountsScreen() {
  const { readOnly } = useCompany();
  const accounts = useSourceAccounts();
  const [params] = useSearchParams();
  const addKind = ADD_KINDS.find((k) => k === params.get("add"));
  const [adding, setAdding] = useState(addKind !== undefined);
  const [edited, setEditing] = useState<SourceAccount | null>(null);
  const [linkedEdit, setLinkedEdit] = useState(params.get("edit"));
  const editing = edited ?? accounts.data?.find((a) => a.id === linkedEdit) ?? null;
  const closeEdit = () => {
    setEditing(null);
    setLinkedEdit(null);
  };
  const [history, setHistory] = useState<SourceAccount | null>(null);
  // Checking against the bank starts here as well as from Wrap up (spec §5.1); it is a read, so the mirror has it too.
  const actions = (
    <>
      <Link className="mb-button mb-button--secondary mb-button--lg" to="/reconciliation">
        Check against the bank
      </Link>
      {readOnly ? null : (
        <Button variant="primary" size="lg" onClick={() => setAdding(true)}>
          Add account
        </Button>
      )}
    </>
  );
  let body: ReactNode;
  const load = loadState(accounts);
  if (load.kind === "failed") body = <ErrorAlert message={`Could not load accounts: ${load.error.message}`} />;
  else if (!accounts.data) body = <p className="mb-report__loading">Loading accounts…</p>;
  else if (accounts.data.length === 0)
    body = (
      <EmptyState
        title="No accounts yet"
        description="Add the bank accounts, cards and loans you keep books for."
        action={readOnly ? null : <Button onClick={() => setAdding(true)}>Add account</Button>}
      />
    );
  else body = <AccountsTable rows={accounts.data} readOnly={readOnly} onEdit={setEditing} onHistory={setHistory} />;
  return (
    <div className="mb-report">
      <PageHeader
        title="Bank & card accounts"
        subtitle="The real accounts your money moves through."
        actions={actions}
      />
      {body}
      <SidePanel open={adding} onClose={() => setAdding(false)} title="Add account" width={520}>
        <AccountForm initialKind={addKind} onDone={() => setAdding(false)} />
      </SidePanel>
      <SidePanel
        open={editing !== null && !readOnly}
        onClose={closeEdit}
        title="Edit account"
        subtitle={editing?.name}
        width={520}
      >
        {editing ? <EditAccountForm key={editing.id} account={editing} onDone={closeEdit} /> : null}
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

interface AccountsTableProps {
  rows: SourceAccount[];
  readOnly: boolean;
  onEdit: (a: SourceAccount) => void;
  onHistory: (a: SourceAccount) => void;
}

function AccountsTable({ rows, readOnly, onEdit, onHistory }: AccountsTableProps) {
  return (
    <table className="mb-journal mb-accounts mb-stack" aria-label="Bank & card accounts">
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
            <th scope="row" className="mb-stack__lead">
              {a.name}
              {a.archived ? <span className="mb-muted"> (archived)</span> : null}
            </th>
            <td>{accountType(a)}</td>
            {/* Empty when unknown, so a phone's stacked row leaves it out rather than showing a dash. */}
            <td>{a.institution ?? ""}</td>
            <td className="mb-num">{a.last4 ? `••${a.last4}` : ""}</td>
            <td className="mb-num mb-stack__end">{formatCents(a.balanceCents)}</td>
            <td>{lastImport(a)}</td>
            <td>
              {readOnly ? null : (
                <Button size="sm" variant="ghost" aria-label={`Edit ${a.name}`} onClick={() => onEdit(a)}>
                  Edit
                </Button>
              )}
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
