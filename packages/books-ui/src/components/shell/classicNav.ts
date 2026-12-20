import type { IconName } from "../icons";
import { activeNavItem, showsPeriod } from "./nav";

/** The conditions a Classic link can hang on; the same ones Coach's Money pills use (`useNavConditions`). */
export type ClassicNavConditions = { mercuryComparison: boolean; invoices: boolean };

export interface ClassicNavLink {
  label: string;
  /** Route path. */
  to: string;
  icon?: IconName;
  /** Shown only when this condition holds (see `useNavConditions` in `AreaNav.tsx`). */
  when?: keyof ClassicNavConditions;
  /** A live count: `questions` is the Questions count (`useQuestionsCount()`), `receipts` the receipts to match. */
  badge?: "questions" | "receipts";
  /** Other paths that also make this link current (same prefix rule as `to`). */
  matches?: string[];
}

/** A labelled group of links. Groups are labels, not links, and are always open (they never fold). */
export interface ClassicNavGroup {
  label: string;
  icon: IconName;
  children: ClassicNavLink[];
}

export type ClassicNavEntry = ClassicNavLink | ClassicNavGroup;

const isGroup = (entry: ClassicNavEntry): entry is ClassicNavGroup => "children" in entry;

/**
 * The Classic sidebar, in order: the 2026-11-27 flat list in Mercury's order and words (owner decision D3; that
 * version's `BOOKS_NAV`, commit 91804db), plus To review right after Home so the owner's questions stay one click
 * away. Reports and Taxes are the only groups, always open. Money overview (`/money`) is not listed: Classic Home is
 * the dashboard. `COACH_AREAS` in `nav.ts` is the source of truth for which routes exist.
 */
export const CLASSIC_NAV: ClassicNavEntry[] = [
  { label: "Home", to: "/", icon: "home" },
  // Lock a month (/month-end/lock) has no line of its own, as on 2026-11-27; as in Coach, it sits under To review.
  { label: "To review", to: "/questions", icon: "help", badge: "questions", matches: ["/month-end"] },
  { label: "Transactions", to: "/transactions", icon: "transactions" },
  {
    label: "Mercury comparison",
    to: "/transactions/mercury-comparison",
    icon: "transactions",
    when: "mercuryComparison",
  },
  { label: "Accounts", to: "/accounts", icon: "bank" },
  { label: "Reconciliation", to: "/reconciliation", icon: "bank" },
  { label: "Import", to: "/import", icon: "upload" },
  { label: "Receipts", to: "/receipts", icon: "receipt", badge: "receipts" },
  { label: "Cleanup tasks", to: "/cleanup-tasks", icon: "tasks" },
  { label: "Journal entries", to: "/journal-entries", icon: "journal" },
  { label: "Invoices", to: "/invoices", icon: "invoice", when: "invoices" },
  {
    label: "Reports",
    icon: "reports",
    children: [
      { label: "Balance sheet", to: "/reports/balance-sheet" },
      { label: "Profit & loss", to: "/reports/profit-and-loss" },
      { label: "Cash flow", to: "/reports/cash-flow" },
      { label: "General ledger", to: "/reports/general-ledger" },
      { label: "Trial balance", to: "/reports/trial-balance" },
      { label: "Prior-period corrections", to: "/reports/prior-period-corrections" },
      { label: "Files for QuickBooks", to: "/reports/quickbooks-files" },
    ],
  },
  {
    label: "Taxes",
    icon: "calendar",
    children: [
      { label: "Tax money", to: "/taxes/tax-money" },
      { label: "Tax summary", to: "/taxes/summary" },
      { label: "Tax mapping", to: "/taxes/mapping" },
      { label: "1099 contractors", to: "/taxes/contractors" },
      { label: "Year end", to: "/taxes/year-end" },
    ],
  },
  { label: "Chart of accounts", to: "/chart-of-accounts", icon: "chart" },
  { label: "Rules", to: "/rules", icon: "rules" },
  { label: "Settings", to: "/settings", icon: "settings" },
];

/** The sidebar footer's Help link (not a group, and not in `CLASSIC_NAV`). */
export const CLASSIC_FOOTER_HELP: ClassicNavLink = { label: "Help", to: "/help", icon: "help" };

const shows = (link: ClassicNavLink, ctx: ClassicNavConditions): boolean => link.when === undefined || ctx[link.when];

/** The sidebar (`entries`, by default `CLASSIC_NAV`) with links whose condition fails dropped, and groups left empty. */
export function classicNav(ctx: ClassicNavConditions, entries: ClassicNavEntry[] = CLASSIC_NAV): ClassicNavEntry[] {
  return entries.flatMap((entry): ClassicNavEntry[] => {
    if (!isGroup(entry)) return shows(entry, ctx) ? [entry] : [];
    const children = entry.children.filter((c) => shows(c, ctx));
    return children.length > 0 ? [{ ...entry, children }] : [];
  });
}

/** Every link in `entries`, top-level and inside groups, in order. */
export function classicLinks(entries: ClassicNavEntry[]): ClassicNavLink[] {
  return entries.flatMap((entry) => (isGroup(entry) ? entry.children : [entry]));
}

/** The most specific link whose path (or one of its `matches`) is `pathname` or a parent of it. */
export function activeClassicLink(entries: ClassicNavEntry[], pathname: string): ClassicNavLink | undefined {
  return activeNavItem(classicLinks(entries), pathname);
}

/**
 * Whether a Classic page shows the period picker: Coach's pages (`showsPeriod`), and Home, whose 2026-11-27 dashboard
 * covers a range (D3, F4). Coach's Home is a letter with no range, so Coach's own rule stays as it is.
 */
export const classicShowsPeriod = (pathname: string): boolean => pathname === "/" || showsPeriod(pathname);
