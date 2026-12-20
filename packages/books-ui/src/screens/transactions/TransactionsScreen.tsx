import { type KeyboardEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import {
  useLedgers,
  useSetReview,
  useTags,
  useTransactionCount,
  useTransactionPages,
  useUndoCategorizeEntries,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type {
  Badge as BadgeKind,
  LedgerNode,
  ReviewStatus,
  TagGroup,
  TransactionCategory,
  TransactionFilter,
  TransactionRow,
} from "../../api/types";
import { Badge, type BadgeTone } from "../../components/Badge";
import { Button } from "../../components/Button";
import { DataGrid, type DataGridApi, type GridColumn, type GridSort } from "../../components/DataGrid";
import { Dialog } from "../../components/Dialog";
import { EmptyState, emptyCase } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { Icon } from "../../components/icons";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useSidePanelParam } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { usePeriod } from "../../components/shell/period";
import { useStyleScoped } from "../../components/shell/style";
import { useSavedUndoToast, useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { isUnreachable } from "../../format/plainError";
import { RuleForm } from "../rules/RuleForm";
import { categoryName } from "./category";
import { EntryPanel } from "./EntryPanel";
import { type RuleOffer, ruleOfferLabel } from "./ruleOffer";
import { BulkTagDialog, TagsCell, TagsLoadFailure } from "./TagPicker";
import { BADGE_LABEL, type TransactionSort, TransactionsFilters, useTransactionFilters } from "./TransactionsFilters";
import { type PendingEdit, usePendingEdits } from "./usePendingEdits";

/**
 * Where "Fix in a later month" goes when no `onPostCorrection` is given: the Cleanup tasks screen, which
 * hosts Task 10's CorrectionDialog (ruling R1 names `/tasks`; the app's route is `/cleanup-tasks`).
 */
export const CORRECTION_PATH = "/cleanup-tasks";

export interface TransactionsScreenProps {
  /** Opens the correcting-entry flow for a locked entry; defaults to `CORRECTION_PATH?correct=<id>`. */
  onPostCorrection?: (entryId: string) => void;
}

type Pending = ReturnType<typeof usePendingEdits>;
const NO_LEDGERS: LedgerNode[] = [];
const NO_TAGS: TagGroup[] = [];
type ScreenDialog = "shortcuts" | "bulkCategory" | "addTag" | "removeTag";
const rowId = (r: TransactionRow): string => r.bankTransactionId;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Splits and closed-period rows are edited in the panel (or by correction), never inline. A deposit that pays an
 * invoice can't be recategorized at all until it is unmatched on Invoices (MATCHED_TO_INVOICE).
 */
const canRecategorize = (row: TransactionRow, readOnly: boolean): boolean =>
  !readOnly && !row.locked && row.paidInvoice === null && row.categories.length <= 1;

/** Why a paying deposit's category is locked (the server's refusal says the same). */
const PAYS_INVOICE_TEXT = "This deposit pays an invoice: unmatch it first.";

/**
 * Transactions (Mercury's §2): tabs and filters in the URL, an infinitely paged grid with inline staged
 * categorization, bulk review, keyboard shortcuts, and the entry side panel at `?entry=<entryId>`.
 */
export function TransactionsScreen({ onPostCorrection }: TransactionsScreenProps) {
  const { company, readOnly } = useCompany();
  const filters = useTransactionFilters();
  const data = useTransactionData(filters.filter);
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  const tags = useTags();
  const tagGroups = tags.data?.groups ?? NO_TAGS;
  const accounts = useSeenAccounts(data.rows, company?.id ?? null);
  const pending = usePendingEdits();
  const gridApi = useRef<DataGridApi>(null);
  const nav = useEntryNavigation(data.rows, gridApi);
  const selection = useRowSelection(data.rows, JSON.stringify(filters.filter), company?.id ?? null);
  const picker = useCategoryPicker(ledgers, pending, gridApi);
  const [dialog, setDialog] = useState<ScreenDialog | null>(null);
  // A bulk tag change clears the selection, and its trigger with the action bar: focus goes to the heading.
  useFocusHeadingOnClose(dialog);
  const onRowKeyDown = useRowKeys({ readOnly, picker, selection, onHelp: () => setDialog("shortcuts") });
  const columns = useColumns(pending.edits, readOnly, picker.open, showTagsColumn(tagGroups, data.rows));
  const postCorrection = useCorrectionHandler(onPostCorrection);
  const rules = useRuleOffers();

  return (
    <div className="mb-tx">
      <ScreenHeader
        total={data.isPending ? null : data.total}
        readOnly={readOnly}
        onHelp={() => setDialog("shortcuts")}
      />
      <TransactionsFilters
        {...filters}
        accounts={accounts}
        ledgers={ledgers}
        categoryLabel={filterCategoryLabel(data.rows, filters.values.category)}
        tagGroups={tagGroups}
      />
      <TagsLoadFailure tags={tags} />
      <GridSection
        data={data}
        columns={columns}
        readOnly={readOnly}
        selection={selection}
        sort={filters.values.sort}
        onSort={(sort) => filters.update({ sort })}
        filtersActive={filters.active}
        onClearFilters={filters.clear}
        nav={nav}
        onRowKeyDown={onRowKeyDown}
        gridApi={gridApi}
      />
      {readOnly ? null : (
        <ActionBar
          selectedRows={selection.rows}
          pending={pending}
          onClearSelection={() => selection.set([])}
          onDialog={setDialog}
          tagsKnown={tags.data !== undefined}
          canAddTag={tagGroups.some((g) => g.tags.some((t) => t.enabled))}
          onCreateRule={rules.create}
        />
      )}
      {picker.target ? <CategoryPopover target={picker.target} ledgers={ledgers} picker={picker} /> : null}
      <ScreenDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        selectedRows={selection.rows}
        ledgers={ledgers}
        onStage={pending.stage}
        onClearSelection={() => selection.set([])}
      />
      <EntryPanel
        {...nav.panelProps}
        onPostCorrection={postCorrection}
        onSplitDirtyChange={pending.setSplitDirty}
        onSplitSaved={pending.unstage}
        onRuleOffer={rules.offerFromPanel}
        ruleOffer={rules.panelOffer}
        onCreateRule={rules.create}
      />
      {rules.form}
      {pending.prompt}
    </div>
  );
}

/** The title and count, Keyboard shortcuts, and "Add transactions" (spec §5.1: the import lives here; not on the mirror). */
function ScreenHeader(props: { total: number | null; readOnly: boolean; onHelp: () => void }) {
  const { total, readOnly, onHelp } = props;
  return (
    <PageHeader
      title="Transactions"
      subtitle="Every dollar in and out, sorted into categories."
      meta={total === null ? undefined : `${total} ${total === 1 ? "transaction" : "transactions"}`}
      actions={
        <>
          <Button variant="ghost" size="sm" aria-keyshortcuts="?" onClick={onHelp}>
            Keyboard shortcuts
          </Button>
          {readOnly ? null : (
            <Link className="mb-button mb-button--primary mb-button--lg" to="/import">
              Add transactions
            </Link>
          )}
        </>
      }
    />
  );
}

interface GridSectionProps {
  data: ReturnType<typeof useTransactionData>;
  columns: GridColumn<TransactionRow>[];
  readOnly: boolean;
  selection: ReturnType<typeof useRowSelection>;
  sort: TransactionSort;
  onSort: (sort: string | null) => void;
  /** Any filter or the search is on: an empty list is then the filters' doing. */
  filtersActive: boolean;
  onClearFilters: () => void;
  nav: ReturnType<typeof useEntryNavigation>;
  onRowKeyDown: ReturnType<typeof useRowKeys>;
  gridApi: RefObject<DataGridApi | null>;
}

function GridSection({
  data,
  columns,
  readOnly,
  selection,
  sort,
  onSort,
  filtersActive,
  onClearFilters,
  nav,
  onRowKeyDown,
  gridApi,
}: GridSectionProps) {
  // No rows and no server: the loading line, never the empty state (the app-wide banner says why, spec H3).
  const failed = data.error && !isUnreachable(data.error) ? data.error : null;
  const empty = failed ? (
    `Could not load transactions: ${failed.message}`
  ) : data.isPending || data.error ? (
    "Loading transactions…"
  ) : (
    <EmptyTransactions filtersActive={filtersActive} readOnly={readOnly} onClearFilters={onClearFilters} />
  );
  return (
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
        sort={SORTS[sort]}
        onSortChange={(s) => onSort(nextSort(s, sort))}
        onActivate={(r) => nav.open(r.entryId)}
        activeRowId={nav.activeRowId}
        onRowKeyDown={onRowKeyDown}
        onEndReached={data.onEndReached}
        apiRef={gridApi}
        empty={empty}
      />
      {data.loadMoreError ? (
        <p role="alert" className="mb-tx__load-error">
          {`Could not load more transactions: ${data.loadMoreError.message}`}
          <Button size="sm" onClick={data.retry}>
            Retry
          </Button>
        </p>
      ) : null}
    </div>
  );
}

interface EmptyTransactionsProps {
  filtersActive: boolean;
  readOnly: boolean;
  onClearFilters: () => void;
}

/**
 * Nothing listed. Say which it is: the business has nothing at all (the next step is adding some), the filters hid
 * everything the period has, or the chosen period is empty while other periods have transactions.
 */
function EmptyTransactions({ filtersActive, readOnly, onClearFilters }: EmptyTransactionsProps) {
  const { from, to } = usePeriod();
  const inPeriod = useTransactionCount({ from, to }, filtersActive);
  const needAll = !filtersActive || inPeriod.data === 0;
  const anywhere = useTransactionCount({}, needAll);
  const which = emptyCase(filtersActive, inPeriod, anywhere);
  if (which === "loading") return "Loading transactions…";
  if (which === "failed") {
    const error = inPeriod.error ?? anywhere.error;
    return (
      <ErrorAlert message={error ? `Could not load transactions: ${error.message}` : "Could not load transactions."} />
    );
  }
  if (which === "filters") {
    const clear = { label: "Clear filters", onClick: onClearFilters };
    return <EmptyState message="No transactions match these filters." action={clear} />;
  }
  if (which === "period") return <EmptyState message="No transactions in this period." />;
  const message = "No transactions yet. Connect your bank or add a statement file.";
  return <EmptyState message={message} action={readOnly ? undefined : { label: "Add transactions", to: "/import" }} />;
}

// ---------- Data, selection and panel navigation ----------

/** All loaded pages as one row list (so selection and Prev/Next span pages), plus paging. */
function useTransactionData(filter: Omit<TransactionFilter, "limit" | "offset">) {
  const pages = useTransactionPages(filter);
  const rows = useMemo(() => pages.data?.pages.flatMap((p) => p.rows) ?? [], [pages.data]);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = pages;
  // A failed page is not retried by scrolling (that would loop): the user retries from the error line.
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);
  return {
    rows,
    total: pages.data?.pages.at(-1)?.total ?? 0,
    isPending: pages.isPending,
    /** The first page failed (no rows to show). */
    error: rows.length === 0 && pages.isError ? pages.error : null,
    loadMoreError: isFetchNextPageError ? pages.error : null,
    retry: () => void fetchNextPage(),
    onEndReached,
  };
}

/** The filtered category's label from the loaded rows (an archived ledger is not in the picker's list). */
function filterCategoryLabel(rows: TransactionRow[], ledgerId: string | null): string | undefined {
  if (!ledgerId) return undefined;
  for (const r of rows) {
    const hit = r.categories.find((c) => c.ledgerId === ledgerId);
    if (hit) return categoryLabel(hit);
  }
  return undefined;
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

function useRowSelection(rows: TransactionRow[], filterKey: string, companyId: string | null) {
  const [selected, setSelected] = useState<string[]>([]);
  // A new filter or company is a new list: start again with nothing selected.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on these changes
  useEffect(() => setSelected([]), [filterKey, companyId]);
  const toggle = useCallback(
    (id: string) => setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id])),
    [],
  );
  const selectedRows = useMemo(() => {
    const ids = new Set(selected);
    return rows.filter((r) => ids.has(rowId(r)));
  }, [rows, selected]);
  return { selected, rows: selectedRows, set: setSelected, toggle };
}

/**
 * "Create a rule for 'PAYEE' → Category" after a categorization is saved: a toast (grid and panel saves) and, for a
 * panel save, the same button in the panel. Choosing it opens `RuleForm` prefilled from the entry.
 */
function useRuleOffers() {
  const toast = useToast();
  const [ruleFor, setRuleFor] = useState<string | null>(null);
  const [panelOffer, setPanelOffer] = useState<RuleOffer | null>(null);
  const create = useCallback((entryId: string) => setRuleFor(entryId), []);
  const offerFromPanel = useCallback(
    (offer: RuleOffer) => {
      setPanelOffer(offer);
      toast.show("Make this a rule?", {
        action: { label: ruleOfferLabel(offer), onClick: () => create(offer.entryId) },
      });
    },
    [toast, create],
  );
  // The panel's offer stays (it is shown only for its entry), so closing the form returns focus to it; from a
  // toast (gone by then), focus goes to the screen's heading.
  useFocusHeadingOnClose(ruleFor);
  const close = () => setRuleFor(null);
  const form = ruleFor ? <RuleForm fromEntryId={ruleFor} onClose={close} /> : null;
  return { create, offerFromPanel, panelOffer, form };
}

/** "Fix in a later month": the caller's handler, else Cleanup tasks with `?correct=<entryId>` (ruling R1). */
function useCorrectionHandler(onPostCorrection: ((entryId: string) => void) | undefined) {
  const navigate = useNavigate();
  return onPostCorrection ?? ((id: string) => navigate(`${CORRECTION_PATH}?correct=${encodeURIComponent(id)}`));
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
  const panelProps = {
    entryId: panel.value,
    onClose: panel.close,
    onPrev: prev ? () => panel.open(prev) : undefined,
    onNext: next ? () => panel.open(next) : undefined,
  };
  return { open: panel.open, activeRowId, panelProps };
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
    if (row.locked) return toast.show("This entry is in a locked month and can't be changed.");
    const status: ReviewStatus = row.reviewStatus === "reviewed" ? "unreviewed" : "reviewed";
    setReview.mutate(
      { entryIds: [row.entryId], status },
      { onError: (e) => toast.show(`Could not update review: ${e.message}`, { tone: "error" }) },
    );
  };
  return (e: KeyboardEvent<HTMLTableRowElement>, row: TransactionRow) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // On a phone the category is words in the row's second line, not a cell: the picker opens at the row.
    const anchor = e.currentTarget.querySelector<HTMLElement>("[data-category-cell]") ?? e.currentTarget;
    const actions: Record<string, (() => void) | undefined> = {
      "?": onHelp,
      r: readOnly ? undefined : () => toggleReview(row),
      c: canRecategorize(row, readOnly) ? () => picker.open(row, anchor) : undefined,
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

/** The Tags column waits for the business's first tag (A12); rows that already carry one count too. */
const showTagsColumn = (groups: TagGroup[], rows: TransactionRow[]): boolean =>
  groups.some((g) => g.tags.length > 0) || rows.some((r) => r.tags.length > 0);

function useColumns(
  edits: Map<string, PendingEdit>,
  readOnly: boolean,
  onPick: (row: TransactionRow, anchor: HTMLElement) => void,
  withTags: boolean,
): GridColumn<TransactionRow>[] {
  return useMemo(
    () => [
      // On a phone (spec §6.3) each row is two lines: the description and amount, then the category with its method and
      // review words, then the date (the line is cut at the row's width). The account is in the filters and the panel.
      {
        id: "date",
        header: "Date",
        width: 112,
        sortable: true,
        narrow: "secondary",
        cell: (r) => formatDate(r.date, "grid"),
      },
      {
        id: "account",
        header: "Account",
        width: "minmax(140px, 0.8fr)",
        narrow: "hidden",
        cell: (r) => r.sourceAccountName,
      },
      {
        id: "category",
        header: "Category",
        width: "minmax(320px, 1.6fr)",
        narrow: "secondary",
        narrowOrder: 0,
        narrowCell: (r) => categoryWords(r, edits.get(r.entryId)),
        cell: (r) => (
          <CategoryCell row={r} edit={edits.get(r.entryId)} editable={canRecategorize(r, readOnly)} onPick={onPick} />
        ),
      },
      {
        id: "description",
        header: "Description",
        width: "minmax(200px, 1.4fr)",
        narrow: "primary",
        cell: (r) => <DescriptionCell row={r} />,
      },
      {
        id: "amount",
        header: "Amount",
        align: "end",
        width: 132,
        narrowWidth: 104,
        sortable: true,
        cell: (r) => formatCents(r.amountCents),
      },
      ...(withTags
        ? [
            {
              id: "tags",
              header: "Tags",
              width: "minmax(120px, 0.7fr)",
              narrow: "secondary" as const,
              narrowCell: (r: TransactionRow) => r.tags.map((t) => t.name).join(", "),
              cell: (r: TransactionRow) => <TagsCell tags={r.tags} />,
            },
          ]
        : []),
    ],
    [edits, readOnly, onPick, withTags],
  );
}

/**
 * The category in words for a phone's second line: its name, how it was categorized (or that it pays an invoice), the
 * review state, and Locked. On a phone a category changes from the row's panel, so this is text, not the picker.
 */
function categoryWords(row: TransactionRow, edit: PendingEdit | undefined): string {
  const status = edit ? (edit.error ? "Not saved" : "Pending") : BADGE_LABEL[row.badge];
  const how = row.paidInvoice && !edit ? `Pays ${row.paidInvoice.number ?? "the invoice"}` : status;
  const review = row.reviewStatus === "unreviewed" ? "To review" : "Reviewed";
  const name = edit?.ledgerName ?? categoryName(row);
  // "Uncategorized Cash Outflow · Uncategorized" says it twice and pushes the date off the line: once is enough.
  const repeats = name.toLowerCase().includes(how.toLowerCase());
  return [name, repeats ? null : how, review, row.locked ? "Locked" : null].filter(Boolean).join(" · ");
}

/** The name of a row's category, for a picker whose ledger may be archived (and so not offered). */
const categoryLabel = (c: TransactionCategory | undefined): string | undefined => c?.ledgerName;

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
      {/* A paying deposit's "Pays INV-…" says how it was categorized; the method badge would only crowd the name. */}
      {row.paidInvoice && !edit ? null : (
        <Badge
          tone={edit ? (edit.error ? "negative" : "warning") : BADGE_TONE[row.badge]}
          title={edit?.error ?? `Categorization method: ${status}`}
        >
          {status}
        </Badge>
      )}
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
      {row.paidInvoice ? <PaidInvoiceNote invoice={row.paidInvoice} /> : null}
      <span className={`mb-tx-review${row.reviewStatus === "unreviewed" ? " mb-tx-review--todo" : ""}`}>
        {row.reviewStatus === "unreviewed" ? "To review" : "Reviewed"}
      </span>
      {row.locked ? (
        <span className="mb-tx-lock" title="Locked month: read-only">
          <Icon name="lock" size={12} />
          <span className="mb-sr-only">Locked</span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * Why the category is locked, short enough to read at the column's minimum width: a lock and "Pays INV-…" (a link to
 * the invoice). The full reason is in the DOM for screen readers and in the title. Keyboard: the entry panel links it.
 */
function PaidInvoiceNote({ invoice }: { invoice: NonNullable<TransactionRow["paidInvoice"]> }) {
  const number = invoice.number ?? "the invoice";
  return (
    <span className="mb-tx-paid" title={`${PAYS_INVOICE_TEXT} It pays ${number}.`}>
      <Icon name="lock" size={12} />
      <span className="mb-sr-only">{PAYS_INVOICE_TEXT}</span>
      <Link tabIndex={-1} to={`/invoices?invoice=${encodeURIComponent(invoice.invoiceId)}`}>
        {`Pays ${number}`}
      </Link>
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
  const popoverClass = useStyleScoped("mb-tx-popover");
  useEffect(() => ref.current?.querySelector("input")?.focus(), []);
  const rect = target.anchor.getBoundingClientRect();
  // Keep the picker's list (up to 320px) on screen for rows near the bottom.
  const top = Math.max(8, Math.min(rect.bottom + 2, window.innerHeight - 380));
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: container of the combobox; Esc and focus-out close it
    <div
      ref={ref}
      className={popoverClass}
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
        selectedLabel={categoryLabel(target.row.categories[0])}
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
  onDialog: (dialog: ScreenDialog) => void;
  /** The tag list loaded: until then "Remove tag" has nothing to offer. */
  tagsKnown: boolean;
  /** An enabled tag exists to add. */
  canAddTag: boolean;
  onCreateRule: (entryId: string) => void;
}

/** Bottom bar: bulk actions for the selection, and "N pending · Save · Discard" for staged edits. */
function ActionBar({ selectedRows, pending, onClearSelection, onDialog, onCreateRule, ...tags }: ActionBarProps) {
  if (selectedRows.length === 0 && pending.count === 0) return null;
  return (
    <div className="mb-tx-actionbar">
      {selectedRows.length > 0 ? (
        <BulkActions rows={selectedRows} onClear={onClearSelection} onDialog={onDialog} {...tags} />
      ) : null}
      {pending.count > 0 ? <PendingActions pending={pending} onCreateRule={onCreateRule} /> : null}
    </div>
  );
}

interface BulkActionsProps {
  rows: TransactionRow[];
  onClear: () => void;
  onDialog: (dialog: ScreenDialog) => void;
  tagsKnown: boolean;
  canAddTag: boolean;
}

/**
 * Review is all-or-nothing on the server, so locked-month rows are left out (and counted). Tags are labels, so "Add
 * tag" and "Remove tag" take every selected row, locked ones too; "Remove tag" only when a selected row has a tag, and
 * disabled until the tag list has loaded (its dialog offers tags from that list).
 */
function BulkActions({ rows, onClear, onDialog, tagsKnown, canAddTag }: BulkActionsProps) {
  const toast = useToast();
  const setReview = useSetReview();
  const bulkReview = async (status: ReviewStatus) => {
    const open = rows.filter((r) => !r.locked);
    const entryIds = [...new Set(open.map((r) => r.entryId))];
    const skipped = rows.length - open.length;
    if (entryIds.length === 0) return toast.show("Entries in a locked month can't be changed.");
    try {
      await setReview.mutateAsync({ entryIds, status });
      const done = `${entryIds.length} marked ${status === "reviewed" ? "reviewed" : "to review"}`;
      toast.show(skipped > 0 ? `${done}; ${skipped} in a locked month skipped` : done, { tone: "success" });
      onClear();
    } catch (e) {
      toast.show(`Could not update review: ${messageOf(e)}`, { tone: "error" });
    }
  };
  return (
    <section className="mb-tx-actionbar__group" aria-label="Selected transactions">
      <span className="mb-tx-actionbar__count">{`${rows.length} selected`}</span>
      <Button size="sm" disabled={setReview.isPending} onClick={() => bulkReview("reviewed")}>
        Mark reviewed
      </Button>
      <Button size="sm" disabled={setReview.isPending} onClick={() => bulkReview("unreviewed")}>
        Mark to review
      </Button>
      <Button size="sm" onClick={() => onDialog("bulkCategory")}>
        Set category…
      </Button>
      {canAddTag ? (
        <Button size="sm" onClick={() => onDialog("addTag")}>
          Add tag
        </Button>
      ) : null}
      {rows.some((r) => r.tags.length > 0) ? (
        <Button size="sm" disabled={!tagsKnown} onClick={() => onDialog("removeTag")}>
          Remove tag
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear selection
      </Button>
    </section>
  );
}

/** The rule offered after a grid save: for the first category saved (a rule has one payee and one category). */
const offerOf = (edit: PendingEdit): RuleOffer => ({
  entryId: edit.entryId,
  payee: edit.label,
  ledgerName: edit.ledgerName,
});

/** "Saved." (or how many), with Undo putting every saved row back in one call (spec C3). */
const savedText = (n: number): string => (n === 1 ? "Saved." : `Saved ${n} categories.`);

function PendingActions({ pending, onCreateRule }: { pending: Pending; onCreateRule: (entryId: string) => void }) {
  const toast = useToast();
  const savedUndo = useSavedUndoToast();
  const undo = useUndoCategorizeEntries();
  const save = async () => {
    const { saved, failed, savedEdits, priors } = await pending.save();
    if (failed > 0) return toast.show(`${failed} not saved (marked in the grid); ${saved} saved`, { tone: "error" });
    if (priors.length > 0) savedUndo(() => undo.mutateAsync({ prior: priors, ruleId: null }), savedText(saved));
    const [first] = savedEdits;
    const offer = first ? offerOf(first) : null;
    if (offer) {
      toast.show("Make this a rule?", {
        action: { label: ruleOfferLabel(offer), onClick: () => onCreateRule(offer.entryId) },
      });
    }
  };
  return (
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
  );
}

interface ScreenDialogsProps {
  dialog: ScreenDialog | null;
  onClose: () => void;
  selectedRows: TransactionRow[];
  ledgers: LedgerNode[];
  onStage: (edits: PendingEdit[]) => void;
  onClearSelection: () => void;
}

function ScreenDialogs({ dialog, onClose, selectedRows, ledgers, onStage, onClearSelection }: ScreenDialogsProps) {
  const tagMode = dialog === "addTag" ? "add" : dialog === "removeTag" ? "remove" : null;
  return (
    <>
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={onClose} />
      {dialog === "bulkCategory" ? (
        <BulkCategoryDialog rows={selectedRows} ledgers={ledgers} onApply={onStage} onClose={onClose} />
      ) : null}
      {tagMode ? (
        <BulkTagDialog mode={tagMode} rows={selectedRows} onClose={onClose} onDone={onClearSelection} />
      ) : null}
    </>
  );
}

interface BulkCategoryDialogProps {
  rows: TransactionRow[];
  ledgers: LedgerNode[];
  onApply: (edits: PendingEdit[]) => void;
  onClose: () => void;
}

const rowsWord = (n: number): string => `${n} split or locked-month ${n === 1 ? "row" : "rows"}`;

/** What "Set category…" left out and why: deposits that pay an invoice first, then split or closed-period rows. */
function skippedText(rows: TransactionRow[], eligible: number): string | null {
  const paying = rows.filter((r) => r.paidInvoice !== null).length;
  const other = rows.length - eligible - paying;
  const parts = [
    paying === 1 ? "1 row pays an invoice and was left as it is" : null,
    paying > 1 ? `${paying} rows pay an invoice and were left as they are` : null,
    other > 0 ? `${rowsWord(other)} skipped` : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? `${parts.join("; ")}.` : null;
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
    const skipped = skippedText(rows, eligible.length);
    if (skipped) toast.show(skipped);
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
