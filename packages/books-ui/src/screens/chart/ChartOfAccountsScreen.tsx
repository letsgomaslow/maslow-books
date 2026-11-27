import { type MouseEvent, useState } from "react";
import { useLedgers } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { LedgerNode, LedgerType } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { SidePanel, useSidePanelParam } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { formatCents } from "../../format/money";
import { LedgerForm } from "./LedgerForm";
import {
  byTypeThenCode,
  filterByType,
  findLedger,
  LEDGER_TYPES,
  sideLabel,
  subTypeLabel,
  treeRows,
  typeLabel,
} from "./ledgerOptions";

type TabId = "all" | LedgerType;
const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" },
  ...LEDGER_TYPES.map((t) => ({ id: t.type, label: t.plural })),
];
const NO_LEDGERS: LedgerNode[] = [];
/** `?ledger=new` opens the add form; `?ledger=<id>` that ledger. */
const NEW = "new";

/**
 * Chart of accounts: the ledger tree by type tab with today's balances. Add account and a row open `LedgerForm`
 * in a side panel (`?ledger=`). The read-only mirror opens ledgers for viewing only.
 */
export function ChartOfAccountsScreen() {
  const { readOnly } = useCompany();
  const ledgers = useLedgers();
  const [tab, setTab] = useState<TabId>("all");
  const panel = useSidePanelParam("ledger");
  useFocusHeadingOnClose(panel.value);
  const all = ledgers.data ?? NO_LEDGERS;
  const roots = byTypeThenCode(tab === "all" ? all : filterByType(all, tab));
  const content = () => {
    if (ledgers.error) return <ErrorAlert message={`Could not load accounts: ${ledgers.error.message}`} />;
    if (ledgers.isPending) return <p className="mb-report__loading">Loading accounts…</p>;
    if (roots.length === 0) return <EmptyState title="No accounts of this type" />;
    return <ChartTable roots={roots} onOpen={panel.open} />;
  };
  return (
    <div className="mb-report">
      <PageHeader
        title="Chart of accounts"
        subtitle="Your full list of categories. Your CPA sees these on your reports."
        actions={
          readOnly ? null : (
            <Button variant="primary" onClick={() => panel.open(NEW)}>
              Add account
            </Button>
          )
        }
      />
      <Tabs
        label="Account type"
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={TABS.map((t) => ({ ...t, content: t.id === tab ? content() : null }))}
      />
      <LedgerPanel
        value={panel.value}
        ledgers={all}
        defaultType={tab === "all" ? "asset" : tab}
        readOnly={readOnly}
        onClose={panel.close}
      />
    </div>
  );
}

interface LedgerPanelProps {
  value: string | null;
  ledgers: LedgerNode[];
  defaultType: LedgerType;
  readOnly: boolean;
  onClose: () => void;
}

function LedgerPanel({ value, ledgers, defaultType, readOnly, onClose }: LedgerPanelProps) {
  const ledger = value && value !== NEW ? findLedger(ledgers, value) : undefined;
  const adding = value === NEW && !readOnly;
  const title = adding ? "Add account" : ledger ? `${ledger.sortCode} ${ledger.name}` : "Account";
  return (
    <SidePanel open={value !== null} onClose={onClose} title={title} width={480}>
      {adding || ledger ? (
        <LedgerForm
          key={value}
          ledger={ledger ?? null}
          ledgers={ledgers}
          defaultType={defaultType}
          readOnly={readOnly}
          onDone={onClose}
        />
      ) : (
        <p className="mb-muted">{ledgers.length === 0 ? "Loading account…" : "This account was not found."}</p>
      )}
    </SidePanel>
  );
}

const HEADERS = [
  ["Code", "mb-coa__code"],
  ["Name", "mb-coa__name"],
  ["Type", ""],
  ["Subtype", ""],
  ["Normal side", ""],
  ["Balance", "mb-num"],
] as const;

function ChartTable({ roots, onOpen }: { roots: LedgerNode[]; onOpen: (id: string) => void }) {
  return (
    <table className="mb-coa" aria-label="Chart of accounts">
      <thead>
        <tr>
          {HEADERS.map(([label, className]) => (
            <th key={label} scope="col" className={className}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {treeRows(roots).map(({ node, depth }) => (
          <ChartRow key={node.id} node={node} depth={depth} onOpen={onOpen} />
        ))}
      </tbody>
    </table>
  );
}

function ChartRow({ node, depth, onOpen }: { node: LedgerNode; depth: number; onOpen: (id: string) => void }) {
  // A click anywhere on the row opens it too; the name button is the keyboard path and gets focus back on close.
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.querySelector("button")?.focus();
    onOpen(node.id);
  };
  return (
    <tr className="mb-coa__row" data-depth={depth} data-archived={node.archived || undefined} onClick={onRowClick}>
      <td className="mb-coa__code">{node.sortCode}</td>
      <th scope="row" className="mb-coa__name" style={{ paddingInlineStart: 12 + depth * 20 }}>
        <button type="button" className="mb-coa__open" onClick={() => onOpen(node.id)}>
          {node.name}
        </button>
        {node.archived ? <Badge>Archived</Badge> : null}
      </th>
      <td>{typeLabel(node.type)}</td>
      <td>{subTypeLabel(node.subType)}</td>
      <td>{sideLabel(node.normalSide)}</td>
      <td className="mb-num">{formatCents(node.balanceCents)}</td>
    </tr>
  );
}
