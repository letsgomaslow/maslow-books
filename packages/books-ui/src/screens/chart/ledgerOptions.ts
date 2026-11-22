import type { LedgerNode, LedgerType, NormalSide } from "../../api/types";

/** The five ledger types in report order, with their singular and tab (plural) labels. */
export const LEDGER_TYPES: { type: LedgerType; label: string; plural: string }[] = [
  { type: "asset", label: "Asset", plural: "Assets" },
  { type: "liability", label: "Liability", plural: "Liabilities" },
  { type: "equity", label: "Equity", plural: "Equity" },
  { type: "revenue", label: "Revenue", plural: "Revenue" },
  { type: "expense", label: "Expense", plural: "Expenses" },
];

export const typeLabel = (type: LedgerType): string => LEDGER_TYPES.find((t) => t.type === type)?.label ?? type;

/** Mercury's subtypes per type (docs/mercury-books research §SubType map); the first is the default. */
export const SUBTYPES: Record<LedgerType, string[]> = {
  asset: ["currentAssets", "nonCurrentAssets", "transfersBetweenAccounts", "uncategorizedAssets"],
  liability: ["currentLiabilities", "nonCurrentLiabilities"],
  equity: ["equity", "retainedEarnings"],
  revenue: ["operatingRevenues", "otherIncome"],
  expense: ["operatingExpenses", "costOfGoodsSold", "otherExpenses"],
};

const SUBTYPE_LABEL: Record<string, string> = {
  nonCurrentAssets: "Non-current assets",
  nonCurrentLiabilities: "Non-current liabilities",
};

/** `operatingExpenses` → `Operating expenses`; an unknown key is humanized the same way. */
export function subTypeLabel(subType: string | null): string {
  if (!subType) return "—";
  const known = SUBTYPE_LABEL[subType];
  if (known) return known;
  const words = subType.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Subtype choices for `type`, keeping `current` (e.g. an imported subtype outside the map) selectable. */
export function subTypeOptions(type: LedgerType, current: string): string[] {
  const options = SUBTYPES[type];
  return current && !options.includes(current) ? [current, ...options] : options;
}

/** Assets and expenses increase with debits; the other types with credits. */
export const defaultSide = (type: LedgerType): NormalSide =>
  type === "asset" || type === "expense" ? "debit" : "credit";

export const sideLabel = (side: NormalSide): string => (side === "debit" ? "Debit" : "Credit");

const typeRank = (type: LedgerType): number => LEDGER_TYPES.findIndex((t) => t.type === type);

/** Top-level accounts in report order (Assets → Expenses), by code within a type. */
export const byTypeThenCode = (nodes: LedgerNode[]): LedgerNode[] =>
  [...nodes].sort((a, b) => typeRank(a.type) - typeRank(b.type) || a.sortCode.localeCompare(b.sortCode));

/** The tree pruned to `type` at every level (a child of another type is dropped with its subtree). */
export function filterByType(nodes: LedgerNode[], type: LedgerType): LedgerNode[] {
  return nodes.filter((n) => n.type === type).map((n) => ({ ...n, children: filterByType(n.children, type) }));
}

/** Parent choices for a ledger of `type`: same-type ledgers, never the ledger itself or one nested under it. */
export function parentOptions(nodes: LedgerNode[], type: LedgerType, selfId: string | null): LedgerNode[] {
  const without = (list: LedgerNode[]): LedgerNode[] =>
    list.filter((n) => n.id !== selfId).map((n) => ({ ...n, children: without(n.children) }));
  return without(filterByType(nodes, type));
}

export function findLedger(nodes: LedgerNode[], id: string): LedgerNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findLedger(n.children, id);
    if (hit) return hit;
  }
  return undefined;
}

/** Depth-first rows of the tree, each with its nesting depth. */
export function treeRows(nodes: LedgerNode[], depth = 0): { node: LedgerNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...treeRows(node.children, depth + 1)]);
}

/** Archive is refused for these server-side (LEDGER_REQUIRED), so it is not offered. */
export const isRequiredLedger = (l: LedgerNode): boolean => l.isRequired || l.requiredPurpose !== null;
