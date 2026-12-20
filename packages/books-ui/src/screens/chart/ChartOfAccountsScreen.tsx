import { type MouseEvent, useState } from "react";
import { useLedgers } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { LedgerNode, LedgerType } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { loadState } from "../../components/loadState";
import { SidePanel, useSidePanelParam } from "../../components/SidePanel";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { useAccountingFirst } from "../../components/shell/style";
import { Tabs } from "../../components/Tabs";
import { formatCents } from "../../format/money";
import { useAccountingDetails } from "./accountingDetails";
import { LedgerForm } from "./LedgerForm";
import {
  ACCOUNTING_TYPES,
  accountingTypeLabel,
  byTypeThenCode,
  filterByType,
  findLedger,
  PLAIN_TYPES,
  sideLabel,
  subTypeLabel,
  treeRows,
  typeLabel,
} from "./ledgerOptions";

type TabId = "all" | LedgerType;
const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" },
  ...PLAIN_TYPES.map((t) => ({ id: t.type, label: t.label })),
];
/** Classic's tabs: the accounting plurals, as on 2026-11-27 (D3). */
const CLASSIC_TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" },
  ...ACCOUNTING_TYPES.map((t) => ({ id: t.type, label: t.plural })),
];
const NO_LEDGERS: LedgerNode[] = [];
/** `?ledger=new` opens the add form; `?ledger=<id>` that category. */
const NEW = "new";

/**
 * Categories (`/chart-of-accounts`): the tree by type tab with today's balances. Add category and a row open
 * `LedgerForm` in a side panel (`?ledger=`). The Code and Normal side columns, and the same two fields in the form,
 * are the accountant's: they sit behind "Show accounting details". The read-only mirror opens categories for viewing.
 * Classic (D3) uses the 2026-11-27 words (Assets … Expenses, Asset, Add account) and shows the details by default.
 */
export function ChartOfAccountsScreen() {
  const { readOnly } = useCompany();
  const ledgers = useLedgers();
  const [tab, setTab] = useState<TabId>("all");
  const panel = useSidePanelParam("ledger");
  const classic = useAccountingFirst();
  const [details, setDetails] = useAccountingDetails(classic);
  const addLabel = classic ? "Add account" : "Add category";
  useFocusHeadingOnClose(panel.value);
  const all = ledgers.data ?? NO_LEDGERS;
  const roots = byTypeThenCode(tab === "all" ? all : filterByType(all, tab));
  const content = () => {
    const load = loadState(ledgers);
    if (load.kind === "failed") return <ErrorAlert message={`Could not load categories: ${load.error.message}`} />;
    if (load.kind === "loading") return <p className="mb-report__loading">Loading categories…</p>;
    if (roots.length === 0 && all.length === 0) {
      return (
        <EmptyState
          message="No categories yet. Finish setup to get the standard list."
          action={{ label: "Continue setup", to: "/onboarding" }}
        />
      );
    }
    if (roots.length === 0) {
      const clear = { label: "Clear filters", onClick: () => setTab("all") };
      return <EmptyState message="No categories match these filters." action={clear} />;
    }
    return <ChartTable roots={roots} details={details} classic={classic} onOpen={panel.open} />;
  };
  return (
    <div className="mb-report">
      <PageHeader
        title="Categories"
        classicTitle="Chart of accounts"
        subtitle="Your full list of categories. Your CPA sees these on your reports."
        actions={
          <>
            <label className="mb-settings__check">
              <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />
              Show accounting details
            </label>
            {readOnly ? null : (
              <Button variant="primary" size="lg" onClick={() => panel.open(NEW)}>
                {addLabel}
              </Button>
            )}
          </>
        }
      />
      <Tabs
        label="Category type"
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={(classic ? CLASSIC_TABS : TABS).map((t) => ({ ...t, content: t.id === tab ? content() : null }))}
      />
      <LedgerPanel
        value={panel.value}
        ledgers={all}
        defaultType={tab === "all" ? "asset" : tab}
        readOnly={readOnly}
        details={details}
        addLabel={addLabel}
        loaded={!ledgers.isPending}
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
  details: boolean;
  /** The add form's title: "Add category" (Coach) or "Add account" (Classic). */
  addLabel: string;
  /** The categories have loaded: a new one's code is suggested from them. */
  loaded: boolean;
  onClose: () => void;
}

function LedgerPanel({ value, ledgers, defaultType, readOnly, details, addLabel, loaded, onClose }: LedgerPanelProps) {
  const ledger = value && value !== NEW ? findLedger(ledgers, value) : undefined;
  const adding = value === NEW && !readOnly;
  const name = ledger && details ? `${ledger.sortCode} ${ledger.name}` : ledger?.name;
  const title = adding ? addLabel : (name ?? "Category");
  return (
    <SidePanel open={value !== null} onClose={onClose} title={title} width={480}>
      {(adding && loaded) || ledger ? (
        <LedgerForm
          key={value}
          ledger={ledger ?? null}
          ledgers={ledgers}
          defaultType={defaultType}
          readOnly={readOnly}
          details={details}
          onDone={onClose}
        />
      ) : (
        <p className="mb-muted">{!loaded ? "Loading category…" : "This category was not found."}</p>
      )}
    </SidePanel>
  );
}

/** Label, class and whether it is an accounting detail (the accountant's word, so the guard skips it). */
const HEADERS = [
  ["Code", "mb-coa__code", true],
  ["Name", "mb-coa__name", false],
  ["Type", "", false],
  ["Subtype", "", false],
  ["Normal side", "", true],
  ["Balance", "mb-num", false],
] as const;

interface TableProps {
  roots: LedgerNode[];
  details: boolean;
  /** Classic: the accounting type names (Asset, Liability …). */
  classic: boolean;
  onOpen: (id: string) => void;
}

function ChartTable({ roots, details, classic, onOpen }: TableProps) {
  return (
    <StackTable className="mb-coa mb-stack" aria-label="Categories">
      <StackHead>
        <StackRow>
          {HEADERS.filter(([, , accounting]) => details || !accounting).map(([label, className, accounting]) => (
            <StackTh key={label} scope="col" className={className} data-cpa-word={accounting || undefined}>
              {label}
            </StackTh>
          ))}
        </StackRow>
      </StackHead>
      <StackBody>
        {treeRows(roots).map(({ node, depth }) => (
          <ChartRow key={node.id} node={node} depth={depth} details={details} classic={classic} onOpen={onOpen} />
        ))}
      </StackBody>
    </StackTable>
  );
}

function ChartRow({
  node,
  depth,
  details,
  classic,
  onOpen,
}: {
  node: LedgerNode;
  depth: number;
  details: boolean;
  classic: boolean;
  onOpen: (id: string) => void;
}) {
  // A click anywhere on the row opens it too; the name button is the keyboard path and gets focus back on close.
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.querySelector("button")?.focus();
    onOpen(node.id);
  };
  return (
    <StackRow
      className="mb-coa__row"
      data-depth={depth}
      data-archived={node.archived || undefined}
      onClick={onRowClick}
    >
      {details ? (
        <StackCell className="mb-coa__code" data-cpa-word>
          {node.sortCode}
        </StackCell>
      ) : null}
      <StackTh scope="row" className="mb-coa__name mb-stack__lead" style={{ paddingInlineStart: 12 + depth * 20 }}>
        <button type="button" className="mb-coa__open" onClick={() => onOpen(node.id)}>
          {node.name}
        </button>
        {node.archived ? <Badge>Archived</Badge> : null}
      </StackTh>
      <StackCell>{classic ? accountingTypeLabel(node.type) : typeLabel(node.type)}</StackCell>
      <StackCell>{subTypeLabel(node.subType)}</StackCell>
      {details ? <StackCell data-cpa-word>{sideLabel(node.normalSide)}</StackCell> : null}
      <StackCell className="mb-num mb-stack__end">{formatCents(node.balanceCents)}</StackCell>
    </StackRow>
  );
}
