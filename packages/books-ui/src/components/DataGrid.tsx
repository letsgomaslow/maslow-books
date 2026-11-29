import {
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
   * `owner` (default): 44px rows for the owner's tables. `dense`: 36px rows and 13px text for the accountant's
   * ledgers (spec §8.10).
   */
  density?: "owner" | "dense";
  /** Overrides the density's row height (px). */
  rowHeight?: number;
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

const track = (w: number | string | undefined): string =>
  w === undefined ? "minmax(120px, 1fr)" : typeof w === "number" ? `${w}px` : w;

/**
 * Virtualized data grid (TanStack Table + Virtual): sticky header, sortable columns, checkbox
 * selection, Up/Down/Home/End/PageUp/PageDown row focus, Enter to activate, Space to select. Only the rows
 * in view (plus overscan) are in the DOM.
 */
export function DataGrid<T>(props: DataGridProps<T>) {
  const { ariaLabel, rows, columns, getRowId, height = "100%", density = "owner", selectable = false } = props;
  const rowHeight = props.rowHeight ?? ROW_HEIGHT[density];
  const scrollRef = useRef<HTMLDivElement>(null);
  const manualSorting = props.onSortChange !== undefined;
  const [sorting, setSorting] = useSorting(props.sort, props.onSortChange);
  const [selection, setSelection] = useSelection(rows, getRowId, props.selectedIds, props.onSelectionChange);

  const defs = useMemo(() => toColumnDefs(columns, manualSorting), [columns, manualSorting]);
  const table = useReactTable({
    data: rows,
    columns: defs,
    getRowId,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    enableRowSelection: selectable,
    manualSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const tableRows = table.getRowModel().rows;
  const template = [selectable ? "40px" : null, ...columns.map((c) => track(c.width))].filter(Boolean).join(" ");

  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    scrollPaddingStart: rowHeight,
  });
  const focus = useRowFocus(scrollRef, tableRows.length, (i) => virtualizer.scrollToIndex(i));
  const virtualItems = virtualizer.getVirtualItems();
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
    <div ref={scrollRef} className={`mb-grid mb-grid--${density}`} style={{ height }}>
      <table
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA grid on a table (focusable rows, Enter activates); td cells map to gridcell
        role="grid"
        aria-label={ariaLabel}
        aria-rowcount={(props.rowCount ?? rows.length) + 1}
        aria-colcount={columns.length + (selectable ? 1 : 0)}
        aria-multiselectable={selectable || undefined}
        className="mb-grid__table"
      >
        <thead className="mb-grid__head">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} aria-rowindex={1} className="mb-grid__row" style={{ gridTemplateColumns: template }}>
              {selectable ? <SelectAllHeader table={table} /> : null}
              {group.headers.map((h) => (
                <HeaderCell key={h.id} header={h} align={columns.find((c) => c.id === h.column.id)?.align} />
              ))}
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
                    <input
                      type="checkbox"
                      aria-label={`Select ${label}`}
                      checked={row.getIsSelected()}
                      onChange={row.getToggleSelectedHandler()}
                      tabIndex={-1}
                    />
                  </td>
                ) : null}
                {row.getVisibleCells().map((cell) => {
                  const align = columns.find((c) => c.id === cell.column.id)?.align;
                  return (
                    <td key={cell.id} className={`mb-grid__cell${align === "end" ? " mb-num" : ""}`}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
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

function HeaderCell<T>({ header, align }: { header: Header<T, unknown>; align?: "start" | "end" }) {
  const sorted = header.column.getIsSorted();
  const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none";
  const label = String(header.column.columnDef.header ?? "");
  const className = `mb-grid__header${align === "end" ? " mb-num" : ""}`;
  if (!header.column.getCanSort()) {
    return (
      <th scope="col" className={className}>
        {label}
      </th>
    );
  }
  const icon = sorted === "asc" ? "sortAsc" : sorted === "desc" ? "sortDesc" : "sortNone";
  return (
    <th scope="col" className={className} aria-sort={ariaSort}>
      <button type="button" className="mb-grid__sort" onClick={header.column.getToggleSortingHandler()}>
        {label}
        <span className="mb-grid__sort-icon" data-sorted={sorted || undefined}>
          <Icon name={icon} size={12} />
        </span>
      </button>
    </th>
  );
}

function SelectAllHeader<T>({ table }: { table: Table<T> }) {
  const all = table.getIsAllRowsSelected();
  const some = table.getIsSomeRowsSelected();
  return (
    <th scope="col" className="mb-grid__header mb-grid__cell--check">
      <input
        type="checkbox"
        aria-label="Select all rows"
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = some && !all;
        }}
        onChange={table.getToggleAllRowsSelectedHandler()}
      />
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
