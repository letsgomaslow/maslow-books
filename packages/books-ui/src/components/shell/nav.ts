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
  /** Shown only while the business is connected to Mercury, or once a Mercury comparison exists. */
  when?: "mercuryComparison";
  children?: NavItem[];
}

/** The left nav, in Mercury's order (Maslow Books subset). */
export const BOOKS_NAV: NavItem[] = [
  { label: "Home", to: "/", icon: "home", usesPeriod: true },
  { label: "Transactions", to: "/transactions", icon: "transactions", usesPeriod: true },
  {
    label: "Mercury comparison",
    to: "/transactions/mercury-comparison",
    icon: "transactions",
    when: "mercuryComparison",
  },
  { label: "Accounts", to: "/accounts", icon: "bank" },
  { label: "Reconciliation", to: "/reconciliation", icon: "bank" },
  { label: "Import", to: "/import", icon: "upload" },
  { label: "Receipts", to: "/receipts", icon: "receipt", badge: "receiptsInbox" },
  { label: "Cleanup tasks", to: "/cleanup-tasks", icon: "tasks", badge: "openTasks" },
  { label: "Journal entries", to: "/journal-entries", icon: "journal", usesPeriod: true },
  { label: "Invoices", to: "/invoices", icon: "invoice" },
  {
    label: "Reports",
    to: "/reports",
    icon: "reports",
    children: [
      { label: "Balance sheet", to: "/reports/balance-sheet", usesPeriod: true },
      { label: "Profit & loss", to: "/reports/profit-and-loss", usesPeriod: true },
      { label: "Cash flow", to: "/reports/cash-flow", usesPeriod: true },
      { label: "General ledger", to: "/reports/general-ledger", usesPeriod: true },
      // A single as-of date of its own, not a range.
      { label: "Trial balance", to: "/reports/trial-balance" },
      { label: "Prior-period corrections", to: "/reports/prior-period-corrections" },
    ],
  },
  {
    label: "Taxes",
    to: "/taxes",
    icon: "calendar",
    // Each Plan 4 screen adds its own item (ruling F15).
    children: [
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

const flat = (items: NavItem[]): NavItem[] => items.flatMap((i) => [i, ...flat(i.children ?? [])]);

/** The most specific nav item whose path is `pathname` or a parent of it. */
export function activeNavItem(items: NavItem[], pathname: string): NavItem | undefined {
  const hits = flat(items).filter((i) =>
    i.to === "/" ? pathname === "/" : pathname === i.to || pathname.startsWith(`${i.to}/`),
  );
  return hits.sort((a, b) => b.to.length - a.to.length)[0];
}
