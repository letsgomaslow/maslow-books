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
  /** Other paths that also make this item current (same prefix rule as `to`). */
  matches?: string[];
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

const isUnder = (pathname: string, path: string): boolean =>
  path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);

/** The longest of the item's own path and its `matches` that `pathname` falls under, or -1 for none. */
const matchLength = (item: NavItem, pathname: string): number =>
  [item.to, ...(item.matches ?? [])].reduce((best, p) => (isUnder(pathname, p) ? Math.max(best, p.length) : best), -1);

/** The most specific nav item whose path (or one of its `matches`) is `pathname` or a parent of it. */
export function activeNavItem(items: NavItem[], pathname: string): NavItem | undefined {
  const hits = flat(items)
    .map((item) => ({ item, len: matchLength(item, pathname) }))
    .filter((h) => h.len >= 0);
  return hits.sort((a, b) => b.len - a.len)[0]?.item;
}

/** A group is current when any of its children is the current page; their paths needn't share a prefix. */
export function isGroupCurrent(item: NavItem, pathname: string): boolean {
  const current = activeNavItem(item.children ?? [], pathname);
  return current !== undefined && (item.children ?? []).some((c) => c === current);
}

export type AreaId = "home" | "questions" | "money" | "taxes" | "settings";

export interface CoachArea {
  id: AreaId;
  label: "Home" | "Questions" | "Money" | "Taxes" | "Settings";
  /** The tab's target. */
  to: string;
  icon: IconName;
  /** The in-area pills, in order; empty for Home and Questions. */
  pages: NavItem[];
  /** Path prefixes that make this area current, beyond `pages`. */
  owns: string[];
}

/** The five Coach areas and the screens each one holds (spec §5.1, §6.4). */
export const COACH_AREAS: CoachArea[] = [
  { id: "home", label: "Home", to: "/", icon: "home", pages: [], owns: [] },
  {
    id: "questions",
    label: "Questions",
    to: "/questions",
    icon: "help",
    pages: [],
    owns: ["/questions", "/cleanup-tasks", "/receipts", "/reconciliation", "/month-end"],
  },
  {
    id: "money",
    label: "Money",
    to: "/money",
    icon: "bank",
    pages: [
      { label: "Overview", to: "/money" },
      { label: "Transactions", to: "/transactions", usesPeriod: true },
      { label: "Reports", to: "/reports/profit-and-loss", usesPeriod: true },
      { label: "Accounts", to: "/accounts" },
      { label: "Invoices", to: "/invoices", when: "invoices" },
      { label: "Mercury comparison", to: "/transactions/mercury-comparison", when: "mercuryComparison" },
      {
        label: "For your accountant",
        to: "/for-your-accountant",
        matches: [
          "/journal-entries",
          "/reports/general-ledger",
          "/reports/trial-balance",
          "/reports/prior-period-corrections",
        ],
      },
    ],
    owns: [
      "/money",
      "/transactions",
      "/import",
      "/reports",
      "/accounts",
      "/invoices",
      "/journal-entries",
      "/for-your-accountant",
    ],
  },
  {
    id: "taxes",
    label: "Taxes",
    to: "/taxes/tax-money",
    icon: "calendar",
    pages: [
      { label: "Tax money", to: "/taxes/tax-money" },
      { label: "Send to your accountant", to: "/taxes/year-end" },
      { label: "1099 contractors", to: "/taxes/contractors" },
      { label: "Tax summary", to: "/taxes/summary" },
      { label: "Tax categories", to: "/taxes/mapping" },
    ],
    owns: ["/taxes"],
  },
  {
    id: "settings",
    label: "Settings",
    to: "/settings",
    icon: "settings",
    pages: [
      { label: "Settings", to: "/settings" },
      { label: "Categories", to: "/chart-of-accounts" },
      { label: "Rules", to: "/rules" },
    ],
    owns: ["/settings", "/chart-of-accounts", "/rules"],
  },
];

/** The area whose longest owned path (or page path) covers `pathname`; Home when none does, so /help and 404 light Home. */
export function activeArea(pathname: string): AreaId {
  let best: { id: AreaId; len: number } = { id: "home", len: -1 };
  for (const area of COACH_AREAS) {
    const paths = [...area.owns, ...area.pages.flatMap((p) => [p.to, ...(p.matches ?? [])])];
    for (const p of paths) {
      if (p !== "/" && isUnder(pathname, p) && p.length > best.len) best = { id: area.id, len: p.length };
    }
  }
  return best.id;
}

/** An area's pills with the conditional ones dropped when their condition doesn't hold. */
export function areaPages(area: AreaId, ctx: { mercuryComparison: boolean; invoices: boolean }): NavItem[] {
  const found = COACH_AREAS.find((a) => a.id === area);
  return (found?.pages ?? []).filter((p) => p.when === undefined || ctx[p.when]);
}
