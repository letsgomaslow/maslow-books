import type { IconName } from "../icons";

export interface NavItem {
  label: string;
  /** Route path. */
  to: string;
  icon?: IconName;
  /** Some page under this pill shows the period picker; which ones is `PERIOD_PAGES` (see `showsPeriod`). */
  usesPeriod?: boolean;
  /**
   * Shown only when the condition holds. `mercuryComparison`: connected to Mercury, or a comparison exists.
   * `invoices`: the business has an invoice, or a saved Mercury token.
   */
  when?: "mercuryComparison" | "invoices";
  /** Other paths that also make this item current (same prefix rule as `to`). */
  matches?: string[];
}

const isUnder = (pathname: string, path: string): boolean =>
  path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);

/** The longest of the item's own path and its `matches` that `pathname` falls under, or -1 for none. */
const matchLength = (item: NavItem, pathname: string): number =>
  [item.to, ...(item.matches ?? [])].reduce((best, p) => (isUnder(pathname, p) ? Math.max(best, p.length) : best), -1);

/** The most specific nav item whose path (or one of its `matches`) is `pathname` or a parent of it. */
export function activeNavItem<T extends NavItem>(items: T[], pathname: string): T | undefined {
  const hits = items.map((item) => ({ item, len: matchLength(item, pathname) })).filter((h) => h.len >= 0);
  return hits.sort((a, b) => b.len - a.len)[0]?.item;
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
      // Overview's figures and charts cover a period (R23).
      { label: "Overview", to: "/money", usesPeriod: true },
      // The import flow lights Transactions ("Add transactions" lives there), with no period picker (R12).
      { label: "Transactions", to: "/transactions", usesPeriod: true, matches: ["/import"] },
      {
        label: "Reports",
        to: "/reports/profit-and-loss",
        usesPeriod: true,
        matches: ["/reports/balance-sheet", "/reports/cash-flow"],
      },
      { label: "Accounts", to: "/accounts" },
      { label: "Invoices", to: "/invoices", when: "invoices" },
      { label: "Mercury comparison", to: "/transactions/mercury-comparison", when: "mercuryComparison" },
      {
        label: "For your accountant",
        to: "/for-your-accountant",
        usesPeriod: true,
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

const ALL_PAGES = { mercuryComparison: true, invoices: true };

/**
 * The pages whose figures cover a date range, by exact path (ruling R12). A pill lights for more pages than these:
 * the import flow lights Transactions and Trial balance lights For your accountant, yet neither has a range.
 */
const PERIOD_PAGES = [
  "/money",
  "/transactions",
  "/reports/profit-and-loss",
  "/reports/balance-sheet",
  "/reports/cash-flow",
  "/journal-entries",
  "/reports/general-ledger",
];

/**
 * Whether the page at `pathname` shows the period picker (spec §5.2: inside the pages that use it, never in the
 * header): its current pill `usesPeriod`, and the page itself is one of `PERIOD_PAGES`.
 */
export function showsPeriod(pathname: string): boolean {
  const item = activeNavItem(areaPages(activeArea(pathname), ALL_PAGES), pathname);
  return item?.usesPeriod === true && PERIOD_PAGES.includes(pathname);
}
