import type { IconName } from "../icons";
import { activeNavItem } from "./nav";

/** The conditions a Classic link can hang on; the same ones Coach's Money pills use (`useNavConditions`). */
export type ClassicNavConditions = { mercuryComparison: boolean; invoices: boolean };

export interface ClassicNavLink {
  label: string;
  /** Route path. */
  to: string;
  icon?: IconName;
  /** Shown only when this condition holds (see `useNavConditions` in `AreaNav.tsx`). */
  when?: keyof ClassicNavConditions;
  /** Shows the Questions count (`useQuestionsCount()`). */
  badge?: "questions";
  /** Other paths that also make this link current (same prefix rule as `to`). */
  matches?: string[];
}

/** A labelled group of links. Groups are labels, not links, and never fold. */
export interface ClassicNavGroup {
  label: string;
  icon: IconName;
  children: ClassicNavLink[];
}

export type ClassicNavEntry = ClassicNavLink | ClassicNavGroup;

const isGroup = (entry: ClassicNavEntry): entry is ClassicNavGroup => "children" in entry;

/** The Classic sidebar, in order (spec R3). `COACH_AREAS` in `nav.ts` is the source of truth for which routes exist. */
export const CLASSIC_NAV: ClassicNavEntry[] = [
  { label: "Home", to: "/", icon: "home" },
  { label: "To review", to: "/questions", icon: "help", badge: "questions" },
  {
    label: "Transactions",
    icon: "transactions",
    children: [
      { label: "All transactions", to: "/transactions" },
      { label: "Add transactions", to: "/import" },
      { label: "Receipts", to: "/receipts" },
      { label: "Mercury comparison", to: "/transactions/mercury-comparison", when: "mercuryComparison" },
    ],
  },
  {
    label: "Month end",
    icon: "tasks",
    children: [
      { label: "Check against the bank", to: "/reconciliation" },
      { label: "To fix", to: "/cleanup-tasks" },
      { label: "Lock a month", to: "/month-end/lock" },
    ],
  },
  {
    label: "Reports",
    icon: "reports",
    children: [
      { label: "Overview", to: "/money" },
      { label: "Profit & loss", to: "/reports/profit-and-loss" },
      { label: "Balance sheet", to: "/reports/balance-sheet" },
      { label: "Cash flow", to: "/reports/cash-flow" },
    ],
  },
  {
    label: "Accountant",
    icon: "journal",
    children: [
      { label: "Journal entries", to: "/journal-entries" },
      { label: "General ledger", to: "/reports/general-ledger" },
      { label: "Trial balance", to: "/reports/trial-balance" },
      { label: "Prior-period corrections", to: "/reports/prior-period-corrections" },
      { label: "Tax categories", to: "/taxes/mapping" },
    ],
  },
  {
    label: "Taxes",
    icon: "calendar",
    children: [
      { label: "Tax money", to: "/taxes/tax-money" },
      { label: "Send to your accountant", to: "/taxes/year-end" },
      { label: "1099 contractors", to: "/taxes/contractors" },
      { label: "Tax summary", to: "/taxes/summary" },
    ],
  },
  { label: "Invoices", to: "/invoices", icon: "invoice", when: "invoices" },
  {
    label: "Setup",
    icon: "settings",
    children: [
      { label: "Bank & card accounts", to: "/accounts" },
      { label: "Chart of accounts", to: "/chart-of-accounts" },
      { label: "Rules", to: "/rules" },
      { label: "Settings", to: "/settings" },
    ],
  },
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
