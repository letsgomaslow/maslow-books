import {
  type Column,
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type Header,
  type Row,
  type RowSelectionState,
  type SortingState,
  type Table,
  useReactTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "./icons";
import { useAccountingFirst } from "./shell/style";
import { useNarrow } from "./shell/useNarrow";

type SortValue = string | number | bigint | null | undefined;

/** One grid column. A small, fully typed surface over TanStack Table's ColumnDef. */
export interface GridColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Enables client-side sorting on this column (compares bigint, number or string). */
  sortValue?: (row: T) => SortValue;
  /** Sortable when sorting is server-side (`onSortChange`) and there is no `sortValue`. */
  sortable?: boolean;
  /** `end` for amounts: right-aligned tabular numbers. */
  align?: "start" | "end";
  /** CSS grid track: a number is px; default `minmax(120px, 1fr)`. */
  width?: number | string;
  /**
   * Below 800px, once a column is `primary` (spec §6.3, owner tables in two lines): `primary` holds the row's first
   * line and, under it, the `secondary` columns' values in one muted line; `below` puts the column's cell (its
   * controls) under those; `hidden` leaves it out. Unset stays a column of its own (e.g. the amount).
   */
  narrow?: "primary" | "secondary" | "below" | "hidden";
  /** What a `secondary` column shows on that line (default `cell`): words, not controls. */
  narrowCell?: (row: T) => ReactNode;
  /**
   * Where a `secondary` value sits on that line, lowest first (unset: after those that set it, in column order). The
   * line is cut at the row's width, so what the row is for goes first.
   */
  narrowOrder?: number;
  /** The column's track below 800px (default `width`); a `primary` column takes the rest of the row. */
  narrowWidth?: number | string;
}

export interface GridSort {
  columnId: string;
  direction: "asc" | "desc";
}

export interface DataGridProps<T> {
  ariaLabel: string;
  rows: T[];
  columns: GridColumn<T>[];
  getRowId: (row: T) => string;
  /** Height of the scroll container; default fills its parent. */
  height?: number | string;
  /**
   * `owner` (Coach's default): 44px rows for the owner's tables. `dense` (Classic's default): 36px rows and 13px
   * text for the accountant's ledgers (spec §8.10).
   */
  density?: "owner" | "dense";
  /** Overrides the density's row height (px). */
  rowHeight?: number;
  /** The row height below 800px when a column is `primary` (default 84: two lines; more when a column is `below`). */
  narrowRowHeight?: number;
  /** Total rows when `rows` is one server page; drives `aria-rowcount`. */
  rowCount?: number;
  /** Enter on a focused row, or a click on it. */
  onActivate?: (row: T) => void;
  /** Row shown as open (e.g. in the side panel). */
  activeRowId?: string | null;
  selectable?: boolean;
  /** Controlled selection (row ids); omit for internal state. */
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  /** Names a row for its checkbox ("Select <label>"); default its id. */
  rowLabel?: (row: T) => string;
  /** Controlled sort. With `onSortChange`, sorting is left to the caller (server-side). */
  sort?: GridSort | null;
  onSortChange?: (sort: GridSort | null) => void;
  empty?: ReactNode;
  /** Keys the grid itself does not handle, pressed on a focused row (e.g. screen shortcuts). */
  onRowKeyDown?: (e: KeyboardEvent<HTMLTableRowElement>, row: T) => void;
  /** Called when the last loaded row scrolls into view: load the next page. */
  onEndReached?: () => void;
  /** Imperative handle, e.g. to put focus back on a row after a side panel closes. */
  apiRef?: Ref<DataGridApi>;
}

export interface DataGridApi {
  /** Scrolls the row into view and focuses it; a no-op for an id not in `rows`. */
  focusRow: (rowId: string) => void;
}

function compare(a: SortValue, b: SortValue): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  return a < b ? -1 : 1;
}

function toColumnDefs<T>(columns: GridColumn<T>[], manualSorting: boolean): ColumnDef<T, SortValue>[] {
  return columns.map((col) => ({
    id: col.id,
    header: col.header,
    accessorFn: (row: T) => col.sortValue?.(row),
    cell: (ctx) => col.cell(ctx.row.original),
    enableSorting: col.sortValue !== undefined || (manualSorting && col.sortable === true),
    sortDescFirst: false,
    sortingFn: (a, b, id) => compare(a.getValue<SortValue>(id), b.getValue<SortValue>(id)),
  }));
}

/** Row heights by density: `--coach-row` and `--coach-row-dense` (spec §7.3). */
const ROW_HEIGHT = { owner: 44, dense: 36 } as const;
/**
 * Below 800px, a row in two lines (spec §6.3), the second of which may wrap once. Still one fixed height, so the
 * virtualizer's sums are unchanged.
 */
const NARROW_ROW_HEIGHT = 84;

/** The two-line phone layout of a grid with a `primary` column: what stays a column and what moves into it. */
interface NarrowLayout<T> {
  shown: GridColumn<T>[];
  secondary: GridColumn<T>[];
  below: GridColumn<T>[];
  /** The columns that move or go: hidden from the table (TanStack column visibility), so their headers go too. */
  visibility: Record<string, boolean>;
}

/** Below 800px, when some column is `primary`, the layout of its two lines; otherwise null (one line, every column). */
function useNarrowLayout<T>(columns: GridColumn<T>[]): NarrowLayout<T> | null {
  const narrow = useNarrow();
  const stacked = narrow && columns.some((c) => c.narrow === "primary");
  return useMemo(() => {
    if (!stacked) return null;
    const moved = columns.filter((c) => c.narrow !== undefined && c.narrow !== "primary");
    return {
      shown: columns.filter((c) => c.narrow === undefined || c.narrow === "primary"),
      secondary: columns
        .filter((c) => c.narrow === "secondary")
        .sort((a, b) => (a.narrowOrder ?? Number.MAX_SAFE_INTEGER) - (b.narrowOrder ?? Number.MAX_SAFE_INTEGER)),
      below: columns.filter((c) => c.narrow === "below"),
      visibility: Object.fromEntries(moved.map((c) => [c.id, false])),
    };
  }, [stacked, columns]);
}

/** The grid's tracks: the selection box, then each shown column (a phone's `primary` takes the rest of the row). */
function gridTemplate<T>(columns: GridColumn<T>[], layout: NarrowLayout<T> | null, selectable: boolean): string {
  const tracks = (layout?.shown ?? columns).map((c) => {
    if (!layout) return track(c.width);
    return c.narrow === "primary" ? "minmax(0, 1fr)" : track(c.narrowWidth ?? c.width);
  });
  return [selectable ? (layout ? "44px" : "40px") : null, ...tracks].filter(Boolean).join(" ");
}

const track = (w: number | string | undefined): string =>
  w === undefined ? "minmax(120px, 1fr)" : typeof w === "number" ? `${w}px` : w;

/**
 * Virtualized data grid (TanStack Table + Virtual): sticky header, sortable columns, checkbox
 * selection, Up/Down/Home/End/PageUp/PageDown row focus, Enter to activate, Space to select. Only the rows
 * in view (plus overscan) are in the DOM.
 */
export function DataGrid<T>(props: DataGridProps<T>) {
  const { ariaLabel, rows, columns, getRowId, height = "100%", selectable = false } = props;
  // Classic defaults to dense rows (R5); an explicit density wins in either style.
  const classic = useAccountingFirst();
  const density = props.density ?? (classic ? "dense" : "owner");
  const layout = useNarrowLayout(columns);
  const rowHeight = layout ? (props.narrowRowHeight ?? NARROW_ROW_HEIGHT) : (props.rowHeight ?? ROW_HEIGHT[density]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const manualSorting = props.onSortChange !== undefined;
  const [sorting, setSorting] = useSorting(props.sort, props.onSortChange);
  const [selection, setSelection] = useSelection(rows, getRowId, props.selectedIds, props.onSelectionChange);

  const defs = useMemo(() => toColumnDefs(columns, manualSorting), [columns, manualSorting]);
  const table = useReactTable({
    data: rows,
    columns: defs,
    getRowId,
    state: { sorting, rowSelection: selection, columnVisibility: layout?.visibility ?? {} },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    enableRowSelection: selectable,
    manualSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const tableRows = table.getRowModel().rows;
  const template = gridTemplate(columns, layout, selectable);

  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    scrollPaddingStart: rowHeight,
  });
  const focus = useRowFocus(scrollRef, tableRows.length, (i) => virtualizer.scrollToIndex(i));
  const virtualItems = virtualizer.getVirtualItems();
  // A narrow window changes the fixed row height: the virtualizer's cached sizes go with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowHeight is the trigger (the virtualizer reads it via estimateSize)
  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer]);
  useImperativeHandle(
    props.apiRef,
    () => ({
      focusRow: (rowId: string) => {
        const index = tableRows.findIndex((r) => r.id === rowId);
        if (index >= 0) focus.moveTo(index);
      },
    }),
    [tableRows, focus.moveTo],
  );
  useEndReached(virtualItems.at(-1)?.index, tableRows.length, props.onEndReached);
  // Exactly one rendered row is tabbable: the active one, or the first in view once it has scrolled away.
  const tabbable = virtualItems.some((v) => v.index === focus.active) ? focus.active : virtualItems[0]?.index;

  const activate = (row: Row<T>) => props.onActivate?.(row.original);
  const onRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, row: Row<T>, index: number) => {
    if (e.target !== e.currentTarget) return;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? rowHeight * 10) / rowHeight) - 1);
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      PageDown: index + page,
      PageUp: index - page,
      Home: 0,
      End: tableRows.length - 1,
    };
    if (e.key in moves) {
      e.preventDefault();
      focus.moveTo(moves[e.key] ?? index);
    } else if (e.key === "Enter") {
      e.preventDefault();
      activate(row);
    } else if (e.key === " " && selectable) {
      e.preventDefault();
      row.toggleSelected();
    } else {
      props.onRowKeyDown?.(e, row.original);
    }
  };
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>, row: Row<T>, index: number) => {
    focus.setActive(index);
    if (!(e.target as HTMLElement).closest("input, button, a, select, textarea, label")) activate(row);
  };

  return (
    <div
      ref={scrollRef}
      className={`mb-grid mb-grid--${density}${layout ? " mb-grid--stacked" : ""}`}
      style={{ height }}
    >
      <table
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA grid on a table (focusable rows, Enter activates); td cells map to gridcell
        role="grid"
        aria-label={ariaLabel}
        aria-rowcount={(props.rowCount ?? rows.length) + 1}
        aria-colcount={(layout?.shown ?? columns).length + (selectable ? 1 : 0)}
        aria-multiselectable={selectable || undefined}
        className="mb-grid__table"
      >
        <thead className="mb-grid__head">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} aria-rowindex={1} className="mb-grid__row" style={{ gridTemplateColumns: template }}>
              {selectable ? <SelectAllHeader table={table} /> : null}
              {group.headers.map((h) => {
                const col = columns.find((c) => c.id === h.column.id);
                const also = col?.narrow === "primary" && layout ? movedSorts(table, layout) : undefined;
                return <HeaderCell key={h.id} header={h} align={col?.align} also={also} />;
              })}
            </tr>
          ))}
        </thead>
        <tbody className="mb-grid__body" style={{ height: virtualizer.getTotalSize() }}>
          {virtualItems.map((v) => {
            const row = tableRows[v.index];
            if (!row) return null;
            const label = props.rowLabel?.(row.original) ?? row.id;
            return (
              <tr
                key={row.id}
                data-index={v.index}
                aria-rowindex={v.index + 2}
                aria-selected={selectable ? row.getIsSelected() : undefined}
                data-open={props.activeRowId === row.id || undefined}
                tabIndex={v.index === tabbable ? 0 : -1}
                className="mb-grid__row mb-grid__row--body"
                style={{ gridTemplateColumns: template, height: rowHeight, transform: `translateY(${v.start}px)` }}
                onFocus={(e) => e.target === e.currentTarget && focus.setActive(v.index)}
                onKeyDown={(e) => onRowKeyDown(e, row, v.index)}
                onClick={(e) => onRowClick(e, row, v.index)}
              >
                {selectable ? (
                  <td className="mb-grid__cell mb-grid__cell--check">
                    {/* The label makes the whole cell the box's target (44px on a phone); a click on it never opens the row. */}
                    <label className="mb-grid__check">
                      <input
                        type="checkbox"
                        aria-label={`Select ${label}`}
                        checked={row.getIsSelected()}
                        onChange={row.getToggleSelectedHandler()}
                        tabIndex={-1}
                      />
                    </label>
                  </td>
                ) : null}
                {row.getVisibleCells().map((cell) => {
                  const col = columns.find((c) => c.id === cell.column.id);
                  const content = flexRender(cell.column.columnDef.cell, cell.getContext());
                  return (
                    <td key={cell.id} className={`mb-grid__cell${col?.align === "end" ? " mb-num" : ""}`}>
                      {layout && col?.narrow === "primary" ? (
                        <StackedCell main={content} row={row.original} layout={layout} />
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 ? <div className="mb-grid__empty">{props.empty ?? "No rows"}</div> : null}
    </div>
  );
}

/**
 * The primary cell on a phone: its own content, then the secondary columns' values on one muted line (the words move
 * with the row, so they stay in its accessible content), then any `below` column's controls.
 */
function StackedCell<T>({ main, row, layout }: { main: ReactNode; row: T; layout: NarrowLayout<T> }) {
  const values = layout.secondary
    .map((c) => ({ id: c.id, node: (c.narrowCell ?? c.cell)(row) }))
    .filter((v) => v.node !== null && v.node !== undefined && v.node !== false && v.node !== "");
  return (
    <div className="mb-grid__lines">
      <div className="mb-grid__line">{main}</div>
      {values.length > 0 ? (
        <div className="mb-grid__line mb-grid__line--second">
          {values.map((v, i) => (
            <Fragment key={v.id}>
              {i > 0 ? <span aria-hidden="true"> · </span> : null}
              {i > 0 ? <span className="mb-sr-only">, </span> : null}
              <span data-column={v.id}>{v.node}</span>
            </Fragment>
          ))}
        </div>
      ) : null}
      {layout.below.map((c) => (
        <div key={c.id} className="mb-grid__below">
          {c.cell(row)}
        </div>
      ))}
    </div>
  );
}

/** The sortable columns that moved into the primary cell: their sort buttons go in its header instead. */
function movedSorts<T>(table: Table<T>, layout: NarrowLayout<T>): Column<T, unknown>[] {
  return [...layout.secondary, ...layout.below]
    .map((c) => table.getColumn(c.id))
    .filter((c): c is Column<T, unknown> => c?.getCanSort() === true);
}

const SORT_WORDS = { asc: "sorted ascending", desc: "sorted descending" } as const;

/** A column's sort button. `spoken`: says its state in words, for a button outside its own column's `aria-sort`. */
function SortButton<T>({ column, spoken = false }: { column: Column<T, unknown>; spoken?: boolean }) {
  const sorted = column.getIsSorted();
  const icon = sorted === "asc" ? "sortAsc" : sorted === "desc" ? "sortDesc" : "sortNone";
  const label = String(column.columnDef.header ?? "");
  const words = `${label}, ${sorted ? SORT_WORDS[sorted] : "not sorted"}`;
  return (
    <button
      type="button"
      className="mb-grid__sort"
      aria-label={spoken ? words : undefined}
      onClick={column.getToggleSortingHandler()}
    >
      {label}
      <span className="mb-grid__sort-icon" data-sorted={sorted || undefined}>
        <Icon name={icon} size={12} />
      </span>
    </button>
  );
}

interface HeaderCellProps<T> {
  header: Header<T, unknown>;
  align?: "start" | "end";
  /** On a phone, the primary column's header also sorts the columns that moved into its cell (e.g. Date). */
  also?: Column<T, unknown>[];
}

function HeaderCell<T>({ header, align, also }: HeaderCellProps<T>) {
  const sorted = header.column.getIsSorted();
  const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none";
  const className = `mb-grid__header${align === "end" ? " mb-num" : ""}`;
  const canSort = header.column.getCanSort();
  return (
    <th scope="col" className={className} aria-sort={canSort ? ariaSort : undefined}>
      {canSort ? <SortButton column={header.column} /> : String(header.column.columnDef.header ?? "")}
      {also?.map((column) => (
        <SortButton key={column.id} column={column} spoken />
      ))}
    </th>
  );
}

function SelectAllHeader<T>({ table }: { table: Table<T> }) {
  const all = table.getIsAllRowsSelected();
  const some = table.getIsSomeRowsSelected();
  return (
    <th scope="col" className="mb-grid__header mb-grid__cell--check">
      <label className="mb-grid__check">
        <input
          type="checkbox"
          aria-label="Select all rows"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = some && !all;
          }}
          onChange={table.getToggleAllRowsSelectedHandler()}
        />
      </label>
    </th>
  );
}

function useSorting(sort: GridSort | null | undefined, onSortChange: ((s: GridSort | null) => void) | undefined) {
  const [internal, setInternal] = useState<SortingState>([]);
  const controlled = sort !== undefined;
  const state: SortingState = controlled
    ? sort
      ? [{ id: sort.columnId, desc: sort.direction === "desc" }]
      : []
    : internal;
  const set = (updater: SortingState | ((old: SortingState) => SortingState)) => {
    const next = typeof updater === "function" ? updater(state) : updater;
    if (!controlled) setInternal(next);
    const first = next[0];
    onSortChange?.(first ? { columnId: first.id, direction: first.desc ? "desc" : "asc" } : null);
  };
  return [state, set] as const;
}

function useSelection<T>(
  rows: T[],
  getRowId: (row: T) => string,
  selectedIds: string[] | undefined,
  onChange: ((ids: string[]) => void) | undefined,
) {
  const [internal, setInternal] = useState<RowSelectionState>({});
  const state: RowSelectionState = selectedIds ? Object.fromEntries(selectedIds.map((id) => [id, true])) : internal;
  const set = (updater: RowSelectionState | ((old: RowSelectionState) => RowSelectionState)) => {
    const next = typeof updater === "function" ? updater(state) : updater;
    if (!selectedIds) setInternal(next);
    onChange?.(rows.map(getRowId).filter((id) => next[id]));
  };
  return [state, set] as const;
}

/**
 * Calls `onEndReached` when the last loaded row is rendered (and again whenever that changes). The caller
 * guards against duplicate loads (e.g. `hasNextPage && !isFetchingNextPage`).
 */
function useEndReached(lastRendered: number | undefined, count: number, onEndReached: (() => void) | undefined) {
  useEffect(() => {
    if (onEndReached && count > 0 && lastRendered === count - 1) onEndReached();
  }, [lastRendered, count, onEndReached]);
}

/** Roving tabindex over virtual rows: scroll the target into view, then focus it once it is rendered. */
function useRowFocus(scrollRef: RefObject<HTMLDivElement | null>, count: number, scrollTo: (i: number) => void) {
  const [active, setActive] = useState(0);
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pending.current === null) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`tr[data-index="${pending.current}"]`);
    if (el) {
      el.focus();
      pending.current = null;
    }
  });
  const moveTo = (i: number) => {
    const next = Math.min(Math.max(i, 0), count - 1);
    pending.current = next;
    setActive(next);
    scrollTo(next);
    // Already rendered (no re-render may follow): focus now.
    const el = scrollRef.current?.querySelector<HTMLElement>(`tr[data-index="${next}"]`);
    if (el) {
      el.focus();
      pending.current = null;
    }
  };
  return { active: Math.min(active, Math.max(count - 1, 0)), setActive, moveTo };
}
