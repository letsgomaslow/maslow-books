// Four fictional statement layouts (and a scanned one) for the PDF renderer. Every bank name here is made up.
import type { StatementKind } from "../import/types.ts";
import { type Cents, formatCents } from "../money.ts";

export type LayoutId = "ledgerline" | "harborPoint" | "summit" | "prairie" | "scanned";

export interface ColumnSpec {
  key: "date" | "description" | "amount" | "withdrawals" | "deposits" | "balance";
  header: string;
  /** Left edge for left-aligned columns; right edge for right-aligned (money) columns. */
  x: number;
  align: "left" | "right";
}

export interface LayoutSpec {
  id: LayoutId;
  bankName: string;
  title: string;
  kind: StatementKind;
  accountMask: string;
  columns: ColumnSpec[];
  dateStyle: "MM/DD/YYYY" | "MM/DD";
  /** How a negative amount or balance prints: `-1,234.56`, `(1,234.56)` or `1,234.56-`. */
  negativeStyle: "minus" | "paren" | "trailingMinus";
  /** Card statements: rows grouped under "Payments and Credits" / "Purchases and Adjustments", amounts positive. */
  cardSections: boolean;
  periodLabel: string;
  balanceLabels: { beginning: string; ending: string };
  /** Line slots for rows on each page (a wrapped row takes two). */
  rowsPerPage: number;
  /** Row indexes that start a new page (overrides `rowsPerPage` when set). */
  pageBreaks: number[] | null;
  /** Descriptions longer than this wrap onto a second line (at a space). */
  wrapAt: number | null;
  /** A "continued on next page" line at the foot of every page but the last. */
  continuedRows: boolean;
  /** A page header (bank, account) and a "Page n of m" footer on every page. */
  pageFurniture: boolean;
  fontSize: number;
  rowHeight: number;
  /** ±`px` jitter: per row in y, per cell in x. */
  jitter: { seed: number; px: number } | null;
  /** Rendered as an image only, with no text layer. */
  scanned: boolean;
}

const BASE = {
  negativeStyle: "minus",
  cardSections: false,
  periodLabel: "Statement Period",
  balanceLabels: { beginning: "Beginning Balance", ending: "Ending Balance" },
  rowsPerPage: 34,
  pageBreaks: null,
  wrapAt: null,
  continuedRows: false,
  pageFurniture: false,
  fontSize: 9,
  rowHeight: 14,
  jitter: null,
  scanned: false,
} as const;

const SIGNED_COLUMNS: ColumnSpec[] = [
  { key: "date", header: "Date", x: 40, align: "left" },
  { key: "description", header: "Description", x: 110, align: "left" },
  { key: "amount", header: "Amount", x: 470, align: "right" },
  { key: "balance", header: "Balance", x: 570, align: "right" },
];

/** 1. Ledgerline Bank, checking: one signed Amount column, a running Balance, `MM/DD/YYYY`, a summary box. */
export const LEDGERLINE: LayoutSpec = {
  ...BASE,
  id: "ledgerline",
  bankName: "Ledgerline Bank",
  title: "Business Checking Statement",
  kind: "bank",
  accountMask: "••4821",
  columns: SIGNED_COLUMNS,
  dateStyle: "MM/DD/YYYY",
};

/** 2. Harbor Point Credit Union, checking: Withdrawals / Deposits, `MM/DD`, wrapped descriptions, 2–3 pages. */
export const HARBOR_POINT: LayoutSpec = {
  ...BASE,
  id: "harborPoint",
  bankName: "Harbor Point Credit Union",
  title: "Member Business Checking",
  kind: "bank",
  accountMask: "••1234",
  columns: [
    { key: "date", header: "Date", x: 40, align: "left" },
    { key: "description", header: "Description", x: 90, align: "left" },
    { key: "withdrawals", header: "Withdrawals", x: 380, align: "right" },
    { key: "deposits", header: "Deposits", x: 470, align: "right" },
    { key: "balance", header: "Balance", x: 570, align: "right" },
  ],
  dateStyle: "MM/DD",
  rowsPerPage: 12,
  wrapAt: 24,
  continuedRows: true,
  pageFurniture: true,
};

/** 3. Summit Rewards Card: sections, positive amounts, Previous / New Balance, a fee and interest summary. */
export const SUMMIT: LayoutSpec = {
  ...BASE,
  id: "summit",
  bankName: "Summit Rewards Card",
  title: "Credit Card Statement",
  kind: "card",
  accountMask: "••7730",
  columns: [
    { key: "date", header: "Date", x: 40, align: "left" },
    { key: "description", header: "Description", x: 100, align: "left" },
    { key: "amount", header: "Amount", x: 540, align: "right" },
  ],
  dateStyle: "MM/DD",
  cardSections: true,
  periodLabel: "Opening/Closing Date",
  balanceLabels: { beginning: "Previous Balance", ending: "New Balance" },
};

/** 4. Prairie Savings: parenthesized negatives, thousands separators, Opening / Closing Balance. */
export const PRAIRIE: LayoutSpec = {
  ...BASE,
  id: "prairie",
  bankName: "Prairie Savings",
  title: "Business Savings Statement",
  kind: "bank",
  accountMask: "••5096",
  columns: SIGNED_COLUMNS,
  dateStyle: "MM/DD/YYYY",
  negativeStyle: "paren",
  balanceLabels: { beginning: "Opening Balance", ending: "Closing Balance" },
};

/** Prairie's trailing-minus variant (`1,234.56-`). */
export const PRAIRIE_TRAILING_MINUS: LayoutSpec = { ...PRAIRIE, negativeStyle: "trailingMinus" };

/** 5. Layout 1 as a scan: an image only, no text layer. */
export const SCANNED: LayoutSpec = { ...LEDGERLINE, id: "scanned", scanned: true };

export const CANONICAL_LAYOUTS: readonly LayoutSpec[] = [LEDGERLINE, HARBOR_POINT, SUMMIT, PRAIRIE, SCANNED];

/** A money cell in the layout's style; thousands separators always. */
export function formatMoney(cents: Cents, style: LayoutSpec["negativeStyle"]): string {
  const abs = formatCents(cents < 0n ? -cents : cents);
  if (cents >= 0n) return abs;
  if (style === "paren") return `(${abs})`;
  if (style === "trailingMinus") return `${abs}-`;
  return `-${abs}`;
}

/** `2026-01-05` as `01/05/2026` or `01/05`. */
export function formatDate(date: string, style: LayoutSpec["dateStyle"] | "MM/DD/YY"): string {
  const [y = "", m = "", d = ""] = date.split("-");
  if (style === "MM/DD") return `${m}/${d}`;
  if (style === "MM/DD/YY") return `${m}/${d}/${y.slice(2)}`;
  return `${m}/${d}/${y}`;
}
