import { type KeyboardEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { useLedgers, useSetReview, useTransactionPages } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Badge as BadgeKind, LedgerNode, ReviewStatus, TransactionFilter, TransactionRow } from "../../api/types";
import { Badge, type BadgeTone } from "../../components/Badge";
import { Button } from "../../components/Button";
import { DataGrid, type DataGridApi, type GridColumn, type GridSort } from "../../components/DataGrid";
import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/icons";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useSidePanelParam } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { EntryPanel } from "./EntryPanel";
import { BADGE_LABEL, type TransactionSort, TransactionsFilters, useTransactionFilters } from "./TransactionsFilters";
import { type PendingEdit, usePendingEdits } from "./usePendingEdits";

/**
 * Where "Post correcting entry" goes when no `onPostCorrection` is given: the Cleanup tasks screen, which
 * hosts Task 10's CorrectionDialog (ruling R1 names `/tasks`; the app's route is `/cleanup-tasks`).
 */
export const CORRECTION_PATH = "/cleanup-tasks";

export interface TransactionsScreenProps {
  /** Opens the correcting-entry flow for a locked entry; defaults to `CORRECTION_PATH?correct=<id>`. */
  onPostCorrection?: (entryId: string) => void;
}

type Pending = ReturnType<typeof usePendingEdits>;
const NO_LEDGERS: LedgerNode[] = [];
const rowId = (r: TransactionRow): string => r.bankTransactionId;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Splits and closed-period rows are edited in the panel (or by correction), never inline. */
const canRecategorize = (row: TransactionRow, readOnly: boolean): boolean =>
  !readOnly && !row.locked && row.categories.length <= 1;

/**
 * Transactions (Mercury's §2): tabs and filters in the URL, an infinitely paged grid with inline staged
 * categorization, bulk review, keyboard shortcuts, and the entry side panel at `?entry=<entryId>`.
 */
export function TransactionsScreen({ onPostCorrection }: TransactionsScreenProps) {
  const { company, readOnly } = useCompany();
  const filters = useTransactionFilters();
  const data = useTransactionData(filters.filter);
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  const accounts = useSeenAccounts(data.rows, company?.id ?? null);
  const pending = usePendingEdits();
  const gridApi = useRef<DataGridApi>(null);
  const nav = useEntryNavigation(data.rows, gridApi);
  const selection = useRowSelection(JSON.stringify(filters.filter), company?.id ?? null);
  const picker = useCategoryPicker(ledgers, pending, gridApi);
  const [dialog, setDialog] = useState<"shortcuts" | "bulkCategory" | null>(null);
  const onRowKeyDown = useRowKeys({ readOnly, picker, selection, onHelp: () => setDialog("shortcuts") });
  const columns = useColumns(pending.edits, readOnly, picker.open);
  const navigate = useNavigate();
  const postCorrection =
    onPostCorrection ?? ((id: string) => navigate(`${CORRECTION_PATH}?correct=${encodeURIComponent(id)}`));
  const selectedRows = useMemo(() => {
    const ids = new Set(selection.selected);
    return data.rows.filter((r) => ids.has(rowId(r)));
  }, [data.rows, selection.selected]);

  return (
    <div className="mb-tx">
      <PageHeader
        title="Transactions"
        meta={data.isPending ? undefined : `${data.total} ${data.total === 1 ? "transaction" : "transactions"}`}
        actions={
          <Button variant="ghost" size="sm" aria-keyshortcuts="?" onClick={() => setDialog("shortcuts")}>
            Keyboard shortcuts
          </Button>
        }
      />
      <TransactionsFilters {...filters} accounts={accounts} ledgers={ledgers} />
      <div className="mb-tx__grid">
        <DataGrid
          ariaLabel="Transactions"
          rows={data.rows}
          columns={columns}
          getRowId={rowId}
          rowCount={data.total}
          selectable={!readOnly}
          selectedIds={selection.selected}
          onSelectionChange={selection.set}
          rowLabel={(r) => r.description}
          sort={SORTS[filters.values.sort]}
          onSortChange={(s) => filters.update({ sort: nextSort(s, filters.values.sort) })}
          onActivate={(r) => nav.open(r.entryId)}
          activeRowId={nav.activeRowId}
          onRowKeyDown={onRowKeyDown}
          onEndReached={data.onEndReached}
          apiRef={gridApi}
          empty={data.isPending ? "Loading transactions…" : "No transactions match these filters"}
        />
      </div>
      {readOnly ? null : (
        <ActionBar
          selectedRows={selectedRows}
          pending={pending}
          onClearSelection={() => selection.set([])}
          onSetCategory={() => setDialog("bulkCategory")}
        />
      )}
      {picker.target ? <CategoryPopover target={picker.target} ledgers={ledgers} picker={picker} /> : null}
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={() => setDialog(null)} />
      {dialog === "bulkCategory" ? (
        <BulkCategoryDialog
          rows={selectedRows}
          ledgers={ledgers}
          onApply={(edits) => pending.stage(edits)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <EntryPanel
        entryId={nav.entryId}
        onClose={nav.close}
        onPrev={nav.onPrev}
        onNext={nav.onNext}
        onPostCorrection={postCorrection}
      />
      {pending.prompt}
    </div>
  );
}

// ---------- Data, selection and panel navigation ----------

/** All loaded pages as one row list (so selection and Prev/Next span pages), plus paging. */
function useTransactionData(filter: Omit<TransactionFilter, "limit" | "offset">) {
  const pages = useTransactionPages(filter);
  const rows = useMemo(() => pages.data?.pages.flatMap((p) => p.rows) ?? [], [pages.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  return { rows, total: pages.data?.pages.at(-1)?.total ?? 0, isPending: pages.isPending, onEndReached };
}

/** Source accounts seen in loaded rows, per company (no route lists them), for the Account filter. */
function useSeenAccounts(rows: TransactionRow[], companyId: string | null): { id: string; name: string }[] {
  const [seen, setSeen] = useState<{ companyId: string | null; byId: Map<string, string> }>({
    companyId,
    byId: new Map(),
  });
  useEffect(() => {
    setSeen((prev) => {
      const byId = new Map(prev.companyId === companyId ? prev.byId : []);
      for (const r of rows) byId.set(r.sourceAccountId, r.sourceAccountName);
      return byId.size === prev.byId.size && prev.companyId === companyId ? prev : { companyId, byId };
    });
  }, [rows, companyId]);
  return useMemo(
    () => [...seen.byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    [seen],
  );
}

function useRowSelection(filterKey: string, companyId: string | null) {
  const [selected, setSelected] = useState<string[]>([]);
  // A new filter or company is a new list: start again with nothing selected.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on these changes
  useEffect(() => setSelected([]), [filterKey, companyId]);
  const toggle = useCallback(
    (id: string) => setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id])),
    [],
  );
  return { selected, set: setSelected, toggle };
}

/** `?entry=` plus Prev/Next in grid order (unique entries of the loaded rows). */
function useEntryNavigation(rows: TransactionRow[], gridApi: RefObject<DataGridApi | null>) {
  const panel = useSidePanelParam("entry");
  const order = useMemo(() => [...new Set(rows.map((r) => r.entryId))], [rows]);
  const index = panel.value === null ? -1 : order.indexOf(panel.value);
  const prev = index > 0 ? order[index - 1] : undefined;
  const next = index >= 0 ? order[index + 1] : undefined;
  const activeRowId = rows.find((r) => r.entryId === panel.value)?.bankTransactionId ?? null;
  useReturnFocus(panel.value, activeRowId, gridApi);
  return {
    entryId: panel.value,
    open: panel.open,
    close: panel.close,
    onPrev: prev ? () => panel.open(prev) : undefined,
    onNext: next ? () => panel.open(next) : undefined,
    activeRowId,
  };
}

/** Closing the panel focuses the grid row of the entry it showed last (j/k may have moved on). */
function useReturnFocus(entryId: string | null, rowIdShown: string | null, gridApi: RefObject<DataGridApi | null>) {
  const lastRow = useRef<string | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (rowIdShown) lastRow.current = rowIdShown;
  }, [rowIdShown]);
  // Runs after the panel's focus trap has restored focus to its opener, so this wins.
  useEffect(() => {
    if (entryId !== null) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (lastRow.current) gridApi.current?.focusRow(lastRow.current);
  }, [entryId, gridApi]);
}

// ---------- Inline categorization and keyboard ----------

interface PickerTarget {
  row: TransactionRow;
  anchor: HTMLElement;
}
type Picker = ReturnType<typeof useCategoryPicker>;

function findLedger(nodes: LedgerNode[], id: string): LedgerNode | undefined {
  for (const n of nodes) {
    const hit = n.id === id ? n : findLedger(n.children, id);
    if (hit) return hit;
  }
  return undefined;
}

/** One split for the full amount, opposite the row's bank line. */
function stagedEdit(row: TransactionRow, ledger: LedgerNode): PendingEdit {
  return {
    entryId: row.entryId,
    label: row.description,
    ledgerId: ledger.id,
    ledgerName: ledger.name,
    amountCents: (-toBigCents(row.amountCents)).toString(),
  };
}

/** The Category cell's popup picker: choosing stages a pending edit (choosing the current one unstages). */
function useCategoryPicker(ledgers: LedgerNode[], pending: Pending, gridApi: RefObject<DataGridApi | null>) {
  const [target, setTarget] = useState<PickerTarget | null>(null);
  const open = useCallback((row: TransactionRow, anchor: HTMLElement) => setTarget({ row, anchor }), []);
  const close = (refocus: boolean) => {
    if (refocus && target) gridApi.current?.focusRow(rowId(target.row));
    setTarget(null);
  };
  const choose = (ledgerId: string) => {
    const ledger = findLedger(ledgers, ledgerId);
    if (target && ledger) {
      if (ledgerId === target.row.categories[0]?.ledgerId) pending.unstage(target.row.entryId);
      else pending.stage([stagedEdit(target.row, ledger)]);
    }
    close(true);
  };
  return { target, open, close, choose, value: target ? pending.edits.get(target.row.entryId)?.ledgerId : undefined };
}

interface RowKeyOptions {
  readOnly: boolean;
  picker: Picker;
  selection: ReturnType<typeof useRowSelection>;
  onHelp: () => void;
}

/** Row shortcuts beyond the grid's own: `r` review, `c` category, `x` select, `?` help. */
function useRowKeys({ readOnly, picker, selection, onHelp }: RowKeyOptions) {
  const setReview = useSetReview();
  const toast = useToast();
  const toggleReview = (row: TransactionRow) => {
    if (row.locked) return toast.show("This entry is in a closed period and can't be changed.");
    const status: ReviewStatus = row.reviewStatus === "reviewed" ? "unreviewed" : "reviewed";
    setReview.mutate(
      { entryIds: [row.entryId], status },
      { onError: (e) => toast.show(`Could not update review: ${e.message}`, { tone: "error" }) },
    );
  };
  return (e: KeyboardEvent<HTMLTableRowElement>, row: TransactionRow) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const anchor = e.currentTarget.querySelector<HTMLElement>("[data-category-cell]");
    const actions: Record<string, (() => void) | undefined> = {
      "?": onHelp,
      r: readOnly ? undefined : () => toggleReview(row),
      c: anchor && canRecategorize(row, readOnly) ? () => picker.open(row, anchor) : undefined,
      x: readOnly ? undefined : () => selection.toggle(rowId(row)),
    };
    const action = actions[e.key];
    if (!action) return;
    // Keep the key from also landing in what the action focuses (e.g. the picker's input).
    e.preventDefault();
    action();
  };
}

// ---------- Columns ----------

const SORTS: Record<TransactionSort, GridSort> = {
  dateDesc: { columnId: "date", direction: "desc" },
  dateAsc: { columnId: "date", direction: "asc" },
  amountDesc: { columnId: "amount", direction: "desc" },
  amountAsc: { columnId: "amount", direction: "asc" },
};

/** The URL `sort` for a header click; a third click on a column flips it instead of clearing. */
function nextSort(clicked: GridSort | null, current: TransactionSort): string | null {
  const now = SORTS[current];
  const want = clicked ?? { columnId: now.columnId, direction: now.direction === "desc" ? "asc" : "desc" };
  const sort = (Object.keys(SORTS) as TransactionSort[]).find(
    (k) => SORTS[k].columnId === want.columnId && SORTS[k].direction === want.direction,
  );
  return sort === undefined || sort === "dateDesc" ? null : sort;
}

const BADGE_TONE: Record<BadgeKind, BadgeTone> = {
  auto: "info",
  rule: "info",
  manual: "neutral",
  matched: "positive",
  uncategorized: "warning",
};

function useColumns(
  edits: Map<string, PendingEdit>,
  readOnly: boolean,
  onPick: (row: TransactionRow, anchor: HTMLElement) => void,
): GridColumn<TransactionRow>[] {
  return useMemo(
    () => [
      { id: "date", header: "Date", width: 112, sortable: true, cell: (r) => formatDate(r.date, "grid") },
      { id: "account", header: "Account", width: "minmax(140px, 0.8fr)", cell: (r) => r.sourceAccountName },
      {
        id: "category",
        header: "Category",
        width: "minmax(320px, 1.6fr)",
        cell: (r) => (
          <CategoryCell row={r} edit={edits.get(r.entryId)} editable={canRecategorize(r, readOnly)} onPick={onPick} />
        ),
      },
      {
        id: "description",
        header: "Description",
        width: "minmax(200px, 1.4fr)",
        cell: (r) => <DescriptionCell row={r} />,
      },
      {
        id: "amount",
        header: "Amount",
        align: "end",
        width: 132,
        sortable: true,
        cell: (r) => formatCents(r.amountCents),
      },
    ],
    [edits, readOnly, onPick],
  );
}

/** The category as the row reports it (not via LedgerPicker, so an archived ledger still shows its name). */
function categoryName(row: TransactionRow): string {
  if (row.categories.length > 1) return `Split (${row.categories.length})`;
  return row.categories[0]?.ledgerName ?? "Uncategorized";
}

interface CategoryCellProps {
  row: TransactionRow;
  edit: PendingEdit | undefined;
  editable: boolean;
  onPick: (row: TransactionRow, anchor: HTMLElement) => void;
}

function CategoryCell({ row, edit, editable, onPick }: CategoryCellProps) {
  const name = edit?.ledgerName ?? categoryName(row);
  const status = edit ? (edit.error ? "Not saved" : "Pending") : BADGE_LABEL[row.badge];
  const body = (
    <>
      <span className="mb-tx-cat__name">{name}</span>
      <Badge
        tone={edit ? (edit.error ? "negative" : "warning") : BADGE_TONE[row.badge]}
        title={edit?.error ?? `Categorization method: ${status}`}
      >
        {status}
      </Badge>
    </>
  );
  return (
    <span className="mb-tx-cat">
      {editable ? (
        <button
          type="button"
          tabIndex={-1}
          className="mb-tx-cat__target mb-tx-cat__target--edit"
          data-category-cell=""
          aria-label={`Change category for ${row.description}, currently ${name} (${status})`}
          onClick={(e) => onPick(row, e.currentTarget)}
        >
          {body}
        </button>
      ) : (
        <span className="mb-tx-cat__target" data-category-cell="">
          {body}
        </span>
      )}
      <span className={`mb-tx-review${row.reviewStatus === "unreviewed" ? " mb-tx-review--todo" : ""}`}>
        {row.reviewStatus === "unreviewed" ? "To review" : "Reviewed"}
      </span>
      {row.locked ? (
        <span className="mb-tx-lock" title="Closed period: read-only">
          <Icon name="lock" size={12} />
          <span className="mb-sr-only">Locked</span>
        </span>
      ) : null}
    </span>
  );
}

function DescriptionCell({ row }: { row: TransactionRow }) {
  const secondary = row.counterparty && row.counterparty !== row.description ? row.counterparty : null;
  return (
    <span className="mb-tx-desc">
      <span className="mb-tx-desc__main">{row.description}</span>
      {secondary ? <span className="mb-tx-desc__secondary">{secondary}</span> : null}
    </span>
  );
}

// ---------- Overlays and bars ----------

/** The Category cell's picker, positioned at the cell but outside the grid (so its clicks stay its own). */
function CategoryPopover({ target, ledgers, picker }: { target: PickerTarget; ledgers: LedgerNode[]; picker: Picker }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector("input")?.focus(), []);
  const rect = target.anchor.getBoundingClientRect();
  // Keep the picker's list (up to 320px) on screen for rows near the bottom.
  const top = Math.max(8, Math.min(rect.bottom + 2, window.innerHeight - 380));
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: container of the combobox; Esc and focus-out close it
    <div
      ref={ref}
      className="mb-tx-popover"
      style={{ top, left: rect.left, width: Math.max(rect.width, 320) }}
      onKeyDownCapture={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        picker.close(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) picker.close(false);
      }}
    >
      <LedgerPicker
        label={`Category for ${target.row.description}`}
        hideLabel
        defaultOpen
        ledgers={ledgers}
        value={picker.value ?? target.row.categories[0]?.ledgerId ?? null}
        onChange={picker.choose}
      />
    </div>,
    document.body,
  );
}

interface ActionBarProps {
  selectedRows: TransactionRow[];
  pending: Pending;
  onClearSelection: () => void;
  onSetCategory: () => void;
}

/** Bottom bar: bulk actions for the selection, and "N pending · Save · Discard" for staged edits. */
function ActionBar({ selectedRows, pending, onClearSelection, onSetCategory }: ActionBarProps) {
  const toast = useToast();
  const setReview = useSetReview();
  if (selectedRows.length === 0 && pending.count === 0) return null;
  const bulkReview = async (status: ReviewStatus) => {
    const open = selectedRows.filter((r) => !r.locked);
    const entryIds = [...new Set(open.map((r) => r.entryId))];
    const skipped = selectedRows.length - open.length;
    if (entryIds.length === 0) return toast.show("Entries in a closed period can't be changed.");
    try {
      await setReview.mutateAsync({ entryIds, status });
      const done = `${entryIds.length} marked ${status === "reviewed" ? "reviewed" : "to review"}`;
      toast.show(skipped > 0 ? `${done}; ${skipped} in a closed period skipped` : done, { tone: "success" });
      onClearSelection();
    } catch (e) {
      toast.show(`Could not update review: ${messageOf(e)}`, { tone: "error" });
    }
  };
  const save = async () => {
    const { saved, failed } = await pending.save();
    if (failed > 0) toast.show(`${failed} not saved (marked in the grid); ${saved} saved`, { tone: "error" });
    else toast.show(`${saved} ${saved === 1 ? "category" : "categories"} saved`, { tone: "success" });
  };
  return (
    <div className="mb-tx-actionbar">
      {selectedRows.length > 0 ? (
        <section className="mb-tx-actionbar__group" aria-label="Selected transactions">
          <span className="mb-tx-actionbar__count">{`${selectedRows.length} selected`}</span>
          <Button size="sm" disabled={setReview.isPending} onClick={() => bulkReview("reviewed")}>
            Mark reviewed
          </Button>
          <Button size="sm" disabled={setReview.isPending} onClick={() => bulkReview("unreviewed")}>
            Mark to review
          </Button>
          <Button size="sm" onClick={onSetCategory}>
            Set category…
          </Button>
          <Button size="sm" variant="ghost" onClick={onClearSelection}>
            Clear selection
          </Button>
        </section>
      ) : null}
      {pending.count > 0 ? (
        <section className="mb-tx-actionbar__group mb-tx-actionbar__group--pending" aria-label="Unsaved changes">
          <span className="mb-tx-actionbar__count">{`${pending.count} pending`}</span>
          <span aria-hidden="true">·</span>
          <Button size="sm" variant="primary" disabled={pending.saving} onClick={save}>
            Save
          </Button>
          <span aria-hidden="true">·</span>
          <Button size="sm" variant="ghost" disabled={pending.saving} onClick={pending.discard}>
            Discard
          </Button>
        </section>
      ) : null}
    </div>
  );
}

interface BulkCategoryDialogProps {
  rows: TransactionRow[];
  ledgers: LedgerNode[];
  onApply: (edits: PendingEdit[]) => void;
  onClose: () => void;
}

/** "Set category…" for the selection: stages one pending edit per eligible row. */
function BulkCategoryDialog({ rows, ledgers, onApply, onClose }: BulkCategoryDialogProps) {
  const toast = useToast();
  const { readOnly } = useCompany();
  const [ledgerId, setLedgerId] = useState<string | null>(null);
  const eligible = rows.filter((r) => canRecategorize(r, readOnly));
  const apply = () => {
    const ledger = ledgerId ? findLedger(ledgers, ledgerId) : undefined;
    if (!ledger) return;
    onApply(eligible.map((r) => stagedEdit(r, ledger)));
    const skipped = rows.length - eligible.length;
    if (skipped > 0) toast.show(`${skipped} split or closed-period ${skipped === 1 ? "row" : "rows"} skipped`);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="Set category"
      description={`Stages a category for ${eligible.length} of ${rows.length} selected. Save from the footer.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ledgerId || eligible.length === 0} onClick={apply}>
            Set category
          </Button>
        </>
      }
    >
      <LedgerPicker label="Category" ledgers={ledgers} value={ledgerId} onChange={setLedgerId} />
    </Dialog>
  );
}

const SHORTCUTS: [string, string][] = [
  ["↑ ↓", "Move between rows"],
  ["Enter", "Open the transaction"],
  ["r", "Mark reviewed / to review"],
  ["c", "Change the category"],
  ["x or Space", "Select the row"],
  ["j k", "Next / previous transaction in the panel"],
  ["Esc", "Close the picker or panel"],
  ["?", "Show these shortcuts"],
];

function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} size="sm" title="Keyboard shortcuts">
      <dl className="mb-shortcuts">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="mb-shortcuts__row">
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
