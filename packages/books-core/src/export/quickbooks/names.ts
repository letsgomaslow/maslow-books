import type { LedgerRecord } from "../../reports/activity.ts";
import type { QbAccount, QbType } from "./types.ts";

/** QuickBooks Desktop's account-name limit; Online's (100) is larger, and both files use the same names (R5). */
export const SEGMENT_MAX = 31;

const PUNCTUATION: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": "'",
  "\u201D": "'",
  "\u2013": "-",
  "\u2014": "-",
  "\u2026": "...",
  "\u2022": "-",
};

/** R5 steps 1–4: ASCII only, no `"`, no tab or line break (each becomes a space). */
function toAscii(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u2022]/g, (c) => PUNCTUATION[c] ?? " ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replaceAll('"', "'");
}

const collapse = (s: string): string => s.replace(/ {2,}/g, " ").trim();

/** A memo or description, safe for every file (R5 steps 1–4 and 6). Writers still apply `formulaSafe`. */
export function cleanText(s: string | null): string {
  return s === null ? "" : collapse(toAscii(s));
}

/** One account-name segment (R5 steps 1–8): no colon, no formula start, never empty. Not cut to length. */
export function cleanSegment(name: string, sortCode: string): string {
  const noColon = collapse(toAscii(name).replace(/\s*:\s*/g, " - "));
  const safe = noColon.replace(/^(?:[=+\-@]+ *)+/, "").trim();
  return safe === "" ? `Account ${sortCode}` : safe;
}

/** Cut to `max` characters, dropping trailing spaces and punctuation the cut leaves (only when it cuts). */
function cut(segment: string, max: number): string {
  if (segment.length <= max) return segment;
  return segment.slice(0, max).replace(/[\s,.;:-]+$/, "");
}

type TypeFields = Pick<LedgerRecord, "sortCode" | "type" | "subType" | "financialAccountType">;

const BY_ACCOUNT_KIND: Record<string, QbType> = {
  bankAccount: "BANK",
  treasury: "BANK",
  creditCard: "CCARD",
  loan: "LTLIAB",
};

const BY_CODE: Record<string, QbType> = { "16900": "OASSET" };

const BY_SUB_TYPE: Record<string, QbType> = {
  currentAssets: "OCASSET",
  transfersBetweenAccounts: "OCASSET",
  nonCurrentAssets: "FIXASSET",
  currentLiabilities: "OCLIAB",
  nonCurrentLiabilities: "LTLIAB",
  equity: "EQUITY",
  retainedEarnings: "EQUITY",
  operatingRevenues: "INC",
  otherIncome: "EXINC",
  costOfGoodsSold: "COGS",
  operatingExpenses: "EXP",
  otherExpenses: "EXEXP",
};

const BY_TYPE: Record<LedgerRecord["type"], QbType> = {
  asset: "OCASSET",
  liability: "OCLIAB",
  equity: "EQUITY",
  revenue: "INC",
  expense: "EXP",
};

const own = <T>(table: Record<string, T>, key: string | null): T | undefined =>
  key !== null && Object.hasOwn(table, key) ? table[key] : undefined;

/** A ledger's own QuickBooks type (R7 steps 1–4), before the parent rule. */
export function qbTypeOf(l: TypeFields): QbType {
  return (
    own(BY_ACCOUNT_KIND, l.financialAccountType) ??
    own(BY_CODE, l.sortCode) ??
    own(BY_SUB_TYPE, l.subType) ??
    BY_TYPE[l.type]
  );
}

/** QuickBooks Online's Type and Detail Type words for a type (the R7 table and its two overrides). */
export function onlineTypeOf(
  t: QbType,
  l: Pick<LedgerRecord, "sortCode" | "requiredPurpose">,
): { type: string; detail: string } {
  switch (t) {
    case "BANK":
      return { type: "Bank", detail: "Checking" };
    case "CCARD":
      return { type: "Credit Card", detail: "Credit Card" };
    case "OCASSET":
      return { type: "Other Current Assets", detail: "Other Current Assets" };
    case "FIXASSET":
      return {
        type: "Fixed Assets",
        detail: l.sortCode === "16645" ? "Accumulated Depreciation" : "Other fixed assets",
      };
    case "OASSET":
      return { type: "Other Assets", detail: "Security Deposits" };
    case "OCLIAB":
      return { type: "Other Current Liabilities", detail: "Other Current Liabilities" };
    case "LTLIAB":
      return { type: "Long Term Liabilities", detail: "Other Long Term Liabilities" };
    case "EQUITY":
      return {
        type: "Equity",
        detail: l.requiredPurpose === "retainedEarnings" ? "Retained Earnings" : "Owner's Equity",
      };
    case "INC":
      return { type: "Income", detail: "Service/Fee Income" };
    case "EXINC":
      return { type: "Other Income", detail: "Other Miscellaneous Income" };
    case "COGS":
      return { type: "Cost of Goods Sold", detail: "Supplies & Materials - COGS" };
    case "EXP":
      return { type: "Expenses", detail: "Other Business Expenses" };
    case "EXEXP":
      return { type: "Other Expense", detail: "Other Miscellaneous Expense" };
    default: {
      const never: never = t;
      throw new Error(`Unknown QuickBooks type ${String(never)}`);
    }
  }
}

interface Node {
  ledger: LedgerRecord;
  children: Node[];
  qbType: QbType;
  flat: boolean;
  segment: string;
}

const bySortCode = (a: Node, b: Node): number =>
  a.ledger.sortCode < b.ledger.sortCode ? -1 : a.ledger.sortCode > b.ledger.sortCode ? 1 : 0;

/** Every ledger of the chart as a forest by `parentId`, siblings in sort-code order. */
function forest(all: LedgerRecord[]): Node[] {
  const nodes = new Map<string, Node>();
  for (const l of all) {
    nodes.set(l.id, { ledger: l, children: [], qbType: qbTypeOf(l), flat: false, segment: "" });
  }
  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const parent = node.ledger.parentId ? nodes.get(node.ledger.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  for (const node of nodes.values()) node.children.sort(bySortCode);
  return roots.sort(bySortCode);
}

/**
 * R7's parent rule, bottom-up, over the whole chart. A ledger is live when it has ever had a line, or a live child
 * stays under it. Live children that all share a type give it to a parent that has never had a line; a parent with
 * lines keeps its type when it matches. Otherwise the live children go flat (to the root) and are returned. Ledgers
 * never posted to stay where they are: they never change a type and are never listed, but they keep their names, so
 * a sibling's name does not move when they are first used (R5, R17).
 */
function applyParentRule(node: Node, posted: Set<string>): { live: boolean; flattened: Node[] } {
  const flattened: Node[] = [];
  const live: Node[] = [];
  for (const child of node.children) {
    const result = applyParentRule(child, posted);
    flattened.push(...result.flattened);
    if (result.live) live.push(child);
  }
  const hasLines = posted.has(node.ledger.id);
  let nested = live.length > 0;
  if (nested) {
    const types = new Set(live.map((c) => c.qbType));
    const [only] = types;
    if (types.size === 1 && only !== undefined && (!hasLines || only === node.qbType)) {
      node.qbType = only;
    } else {
      for (const child of live) child.flat = true;
      flattened.push(...live);
      node.children = node.children.filter((c) => !c.flat);
      nested = false;
    }
  }
  return { live: hasLines || nested, flattened };
}

/** Each sibling's segment: cleaned, cut, and given ` (2)`, ` (3)`… when it repeats a name (case-insensitive, R5). */
function nameSiblings(siblings: Node[]): void {
  const taken = new Set<string>();
  for (const node of siblings) {
    const base = cleanSegment(node.ledger.name, node.ledger.sortCode);
    let segment = cut(base, SEGMENT_MAX);
    for (let n = 2; taken.has(segment.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      segment = `${cut(base, SEGMENT_MAX - suffix.length)}${suffix}`;
    }
    taken.add(segment.toLowerCase());
    node.segment = segment;
    nameSiblings(node.children);
  }
}

/** Whether a node is listed: it has lines in the range, or a child listed under it does (R10, R17). */
function isListed(node: Node, used: Set<string>): boolean {
  return used.has(node.ledger.id) || node.children.some((c) => isListed(c, used));
}

function toAccounts(nodes: Node[], parentSegments: string[], used: Set<string>, out: QbAccount[]): void {
  for (const node of nodes) {
    if (!isListed(node, used)) continue;
    const segments = [...parentSegments, node.segment];
    const online = onlineTypeOf(node.qbType, node.ledger);
    out.push({
      ledgerId: node.ledger.id,
      sortCode: node.ledger.sortCode,
      fullName: segments.join(":"),
      segments,
      qbType: node.qbType,
      onlineType: online.type,
      onlineDetail: online.detail,
      shortenedFrom: node.segment === node.ledger.name ? null : node.ledger.name,
      flat: node.flat,
    });
    toAccounts(node.children, segments, used, out);
  }
}

/**
 * The accounts both QuickBooks files list: every ledger used in the range and its parents (R10), typed by R7 and its
 * parent rule, named by R5. Names and types are worked out from the whole chart, with `posted` (every ledger that has
 * ever had a line, at any date) deciding the parent rule, so an account keeps its name and type from one range to the
 * next (R18). Parents come before children; siblings (and roots) go in sort-code order.
 */
export function quickBooksAccounts(
  all: LedgerRecord[],
  usedIds: Set<string>,
  posted: Set<string> = usedIds,
): QbAccount[] {
  const roots: Node[] = [];
  for (const root of forest(all)) {
    const { flattened } = applyParentRule(root, posted);
    roots.push(root, ...flattened);
  }
  roots.sort(bySortCode);
  nameSiblings(roots);
  const out: QbAccount[] = [];
  toAccounts(roots, [], usedIds, out);
  return out;
}
