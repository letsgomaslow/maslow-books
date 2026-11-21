import type { Cents } from "../money.ts";
import type { LedgerRecord } from "./activity.ts";
import type { NormalSide, ReportRow } from "./types.ts";

export const zeros = (width: number): Cents[] => Array.from({ length: width }, () => 0n);
export const add = (a: Cents[], b: Cents[]): Cents[] => a.map((v, i) => v + (b[i] ?? 0n));
export const sumAll = (width: number, lists: Cents[][]): Cents[] => lists.reduce(add, zeros(width));
/** Debit-positive figures shown on `side`. */
export const onSide = (side: NormalSide, raw: Cents[]): Cents[] => (side === "credit" ? raw.map((v) => -v) : [...raw]);
export const sideOfType = (type: string): NormalSide => (type === "asset" || type === "expense" ? "debit" : "credit");

/** A ledger with its own and own+descendant figures (debit-positive). */
export interface LedgerNode {
  ledger: LedgerRecord;
  own: Cents[];
  total: Cents[];
  children: LedgerNode[];
}

/** Ledgers to show: everything not archived, plus archived ledgers that still carry figures. */
export function visible(list: LedgerRecord[], raw: Map<string, Cents[]>): LedgerRecord[] {
  return list.filter((l) => !l.archived || raw.has(l.id));
}

/** Nest `list` (sort-code ordered) by parentId; a parent outside `list` makes the ledger a root. */
export function buildForest(list: LedgerRecord[], raw: Map<string, Cents[]>, width: number): LedgerNode[] {
  const nodes = new Map<string, LedgerNode>(
    list.map((l) => [l.id, { ledger: l, own: raw.get(l.id) ?? zeros(width), total: zeros(width), children: [] }]),
  );
  const roots: LedgerNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.ledger.parentId ? nodes.get(node.ledger.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const fill = (node: LedgerNode): Cents[] => {
    node.total = sumAll(width, [node.own, ...node.children.map(fill)]);
    return node.total;
  };
  roots.forEach(fill);
  return roots;
}

export function ledgerRow(node: LedgerNode): ReportRow {
  const { ledger } = node;
  return {
    name: ledger.name,
    rowKind: "ledger",
    ledgerId: ledger.id,
    sortCode: ledger.sortCode,
    type: ledger.type,
    ...(ledger.subType ? { subType: ledger.subType } : {}),
    normalSide: ledger.normalSide,
    amounts: onSide(ledger.normalSide, node.own),
    totalAmounts: onSide(ledger.normalSide, node.total),
    children: node.children.map(ledgerRow),
  };
}

/**
 * A summary row and its debit-positive total. Summaries have no own ledger, so (as in Mercury's reports)
 * their `amounts` are zero and the group total is in `totalAmounts`.
 */
export function summaryRow(
  head: { name: string; type: string; subType?: string },
  raw: Cents[],
  children: ReportRow[],
): { row: ReportRow; raw: Cents[] } {
  const side = sideOfType(head.type);
  const row: ReportRow = {
    ...head,
    rowKind: "summary",
    normalSide: side,
    amounts: zeros(raw.length),
    totalAmounts: onSide(side, raw),
    children,
  };
  return { row, raw };
}

/** A summary over ledger roots, e.g. "Current Assets" or "Operating Expenses". */
export function sectionRow(head: { name: string; type: string; subType?: string }, nodes: LedgerNode[], width: number) {
  return summaryRow(
    head,
    sumAll(
      width,
      nodes.map((n) => n.total),
    ),
    nodes.map(ledgerRow),
  );
}

/** Credit-side computed row (Gross Profit, Net Profit, …) from a debit-positive figure. */
export function computedRow(name: string, raw: Cents[]): ReportRow {
  const amounts = onSide("credit", raw);
  return { name, rowKind: "computed", normalSide: "credit", amounts, totalAmounts: [...amounts], children: [] };
}

export interface SectionDef {
  subType: string;
  name: string;
  type: string;
}

/** Roots grouped by subType: every `known` section in order, then unknown subTypes in sort-code order. */
export function groupBySubType(roots: LedgerNode[], known: SectionDef[]): { def: SectionDef; nodes: LedgerNode[] }[] {
  const groups = new Map<string, { def: SectionDef; nodes: LedgerNode[] }>(
    known.map((def) => [def.subType, { def, nodes: [] }]),
  );
  for (const node of roots) {
    const subType = node.ledger.subType ?? "other";
    let group = groups.get(subType);
    if (!group) {
      group = { def: { subType, name: humanize(subType), type: node.ledger.type }, nodes: [] };
      groups.set(subType, group);
    }
    group.nodes.push(node);
  }
  return [...groups.values()];
}

/** `nonCurrentAssets` -> `Non Current Assets`. */
function humanize(subType: string): string {
  const words = subType.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_-]+/);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
