import type { IconName } from "../icons";

export interface NavItem {
  label: string;
  /** Route path. A group (with `children`) uses it only to match the current location. */
  to: string;
  icon?: IconName;
  /** Live count shown beside the label. */
  badge?: "openTasks" | "receiptsInbox";
  /** Show the period timeline in the header on this screen. */
  usesPeriod?: boolean;
  /**
   * Shown only when the condition holds. `mercuryComparison`: connected to Mercury, or a comparison exists.
   * `invoices`: the business has an invoice, or a saved Mercury token.
   */
  when?: "mercuryComparison" | "invoices";
  /** A group the owner can fold away; its open or closed state is remembered under `storageKey`. */
  collapsible?: { storageKey: string };
  children?: NavItem[];
}

/** The left nav, grouped around the owner's questions (spec §5.1). */
export const BOOKS_NAV: NavItem[] = [
  { label: "Home", to: "/", icon: "home", usesPeriod: true },
  {
    label: "Transactions",
    to: "/transactions",
    icon: "transactions",
    children: [
      { label: "All transactions", to: "/transactions", usesPeriod: true },
      { label: "Add transactions", to: "/import" },
      { label: "Receipts", to: "/receipts", badge: "receiptsInbox" },
      { label: "Mercury comparison", to: "/transactions/mercury-comparison", when: "mercuryComparison" },
    ],
  },
  {
    label: "Month end",
    to: "/month-end",
    icon: "tasks",
    children: [
      { label: "Check against the bank", to: "/reconciliation" },
      { label: "To fix", to: "/cleanup-tasks", badge: "openTasks" },
      { label: "Lock a month", to: "/month-end/lock" },
    ],
  },
  {
    label: "Reports",
    to: "/reports",
    icon: "reports",
    children: [
      { label: "Profit & loss", to: "/reports/profit-and-loss", usesPeriod: true },
      { label: "Balance sheet", to: "/reports/balance-sheet", usesPeriod: true },
      { label: "Cash flow", to: "/reports/cash-flow", usesPeriod: true },
    ],
  },
  {
    label: "Taxes & CPA",
    to: "/taxes",
    icon: "calendar",
    children: [
      { label: "Send to my CPA", to: "/taxes/year-end" },
      { label: "Tax money", to: "/taxes/tax-money" },
      { label: "1099 contractors", to: "/taxes/contractors" },
      { label: "Tax summary", to: "/taxes/summary" },
    ],
  },
  { label: "Invoices", to: "/invoices", icon: "invoice", when: "invoices" },
  {
    label: "Setup",
    to: "/setup",
    icon: "settings",
    children: [
      { label: "Bank & card accounts", to: "/accounts" },
      { label: "Categories", to: "/chart-of-accounts" },
      { label: "Rules", to: "/rules" },
      { label: "Settings", to: "/settings" },
    ],
  },
  {
    label: "For your accountant",
    to: "/for-your-accountant",
    icon: "journal",
    collapsible: { storageKey: "maslow-books.nav.accountant" },
    children: [
      { label: "Journal entries", to: "/journal-entries", usesPeriod: true },
      { label: "General ledger", to: "/reports/general-ledger", usesPeriod: true },
      // A single as-of date of its own, not a range.
      { label: "Trial balance", to: "/reports/trial-balance" },
      { label: "Fixes in a later month", to: "/reports/prior-period-corrections" },
      { label: "Tax categories", to: "/taxes/mapping" },
    ],
  },
  { label: "Help", to: "/help", icon: "help" },
];

/** Children before their group, so a child that shares its group's path wins a tie in `activeNavItem`. */
const flat = (items: NavItem[]): NavItem[] => items.flatMap((i) => [...flat(i.children ?? []), i]);

/** The most specific nav item whose path is `pathname` or a parent of it. */
export function activeNavItem(items: NavItem[], pathname: string): NavItem | undefined {
  const hits = flat(items).filter((i) =>
    i.to === "/" ? pathname === "/" : pathname === i.to || pathname.startsWith(`${i.to}/`),
  );
  return hits.sort((a, b) => b.to.length - a.to.length)[0];
}

/** A group is current when any of its children is the current page; their paths needn't share a prefix. */
export function isGroupCurrent(item: NavItem, pathname: string): boolean {
  const current = activeNavItem(item.children ?? [], pathname);
  return current !== undefined && (item.children ?? []).some((c) => c === current);
}
