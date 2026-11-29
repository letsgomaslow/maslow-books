import type { CentsString } from "../../api/types";
import { Term } from "../../components/coach/Term";
import { HelpTerm } from "../../components/HelpTerm";
import { Icon } from "../../components/icons";
import { formatCents, toBigCents } from "../../format/money";
import { CHECK_ROW_KEY, type ModelColumn, type ModelRow, type ReportModel } from "./model";

export interface ReportTableProps {
  /** The table's accessible name, e.g. "Balance sheet". */
  label: string;
  model: ReportModel;
  /** Keys of rows whose children are hidden. */
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** A drillable cell was activated (click, Enter or Space). */
  onDrill: (row: ModelRow, column: ModelColumn, value: CentsString, trigger: HTMLElement) => void;
}

interface VisibleRow {
  row: ModelRow;
  depth: number;
}

function visibleRows(rows: ModelRow[], collapsed: ReadonlySet<string>, depth = 0): VisibleRow[] {
  return rows.flatMap((row) => [
    { row, depth },
    ...(collapsed.has(row.key) ? [] : visibleRows(row.children, collapsed, depth + 1)),
  ]);
}

/** Every row key that has children: what "Collapse all" collapses. */
export function parentKeys(rows: ModelRow[]): string[] {
  return rows.flatMap((r) => (r.children.length > 0 ? [r.key, ...parentKeys(r.children)] : []));
}

/** Zero in a ledger row (or a passing column of the balance check) reads as a dash; totals and computed lines keep `0.00`. */
const display = (row: ModelRow, value: CentsString): string =>
  (row.kind === "ledger" || row.key === CHECK_ROW_KEY) && toBigCents(value) === 0n ? "—" : formatCents(value);

/** The balance check as the screen shows it: nothing while every column passes, else a "Needs a look" line. */
function needsALook(footer: ModelRow | undefined): ModelRow | null {
  if (!footer || footer.values.every((v) => toBigCents(v) === 0n)) return null;
  return {
    ...footer,
    heading: "Needs a look",
    note: "What you own should equal what you owe plus owner money. This is how far off it is.",
  };
}

/**
 * A report tree as a table: a sticky first column of names (parents expand and collapse with a button
 * carrying `aria-expanded`), one right-aligned column per period, bold summary and computed rows, and
 * ledger cells that drill down as buttons.
 */
export function ReportTable({ label, model, collapsed, onToggle, onDrill }: ReportTableProps) {
  const rows = visibleRows(model.rows, collapsed);
  const footer = needsALook(model.footer);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1)
    <section className="mb-report__scroll" aria-label={`${label}, scrollable`} tabIndex={0}>
      <table className="mb-report-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col" className="mb-report-cell mb-report-cell--head mb-report-cell--name">
              Category
            </th>
            {model.columns.map((c) => (
              <th key={c.key} scope="col" className="mb-report-cell mb-report-cell--head mb-num">
                {c.label}
                {c.sublabel ? <span className="mb-report-table__sublabel">{c.sublabel}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, depth }) => (
            <Row
              key={row.key}
              row={row}
              depth={depth}
              columns={model.columns}
              expanded={!collapsed.has(row.key)}
              onToggle={onToggle}
              onDrill={onDrill}
            />
          ))}
        </tbody>
        {footer ? (
          <tfoot>
            <Row row={footer} depth={0} columns={model.columns} expanded onToggle={onToggle} onDrill={onDrill} />
          </tfoot>
        ) : null}
      </table>
    </section>
  );
}

interface RowProps {
  row: ModelRow;
  depth: number;
  columns: ModelColumn[];
  expanded: boolean;
  onToggle: (key: string) => void;
  onDrill: ReportTableProps["onDrill"];
}

function Row({ row, depth, columns, expanded, onToggle, onDrill }: RowProps) {
  const indent = { paddingInlineStart: 8 + depth * 16 };
  return (
    <tr
      className={`mb-report-table__row mb-report-table__row--${row.kind}${row.kept ? " mb-report-table__row--kept" : ""}`}
    >
      <th
        scope="row"
        className={`mb-report-cell mb-report-cell--name${row.help ? " mb-report-cell--help" : ""}`}
        style={indent}
        title={row.note}
      >
        {row.children.length > 0 ? (
          <button
            type="button"
            className="mb-report-table__toggle"
            aria-expanded={expanded}
            onClick={() => onToggle(row.key)}
          >
            <span className="mb-report-table__chevron" data-expanded={expanded || undefined}>
              <Icon name="chevronDown" size={14} />
            </span>
            {row.heading ?? row.name}
          </button>
        ) : (
          <span className="mb-report-table__leaf">{row.heading ?? row.name}</span>
        )}
        {row.term ? <Term>{row.term}</Term> : null}
        {row.help ? <HelpTerm id={row.help} /> : null}
      </th>
      {row.values.map((value, i) => {
        const column = columns[i];
        const text = display(row, value);
        return (
          <td key={column?.key ?? i} className="mb-report-cell mb-num">
            {row.drill && column ? (
              <button
                type="button"
                className="mb-report-table__drill"
                aria-label={`${row.label ?? row.name}, ${column.label}: ${formatCents(value)}`}
                onClick={(e) => onDrill(row, column, value, e.currentTarget)}
              >
                {text}
              </button>
            ) : (
              text
            )}
          </td>
        );
      })}
    </tr>
  );
}
