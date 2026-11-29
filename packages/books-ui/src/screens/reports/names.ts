/** Money's three statements, by their route names. */
export type StatementKind = "balance-sheet" | "profit-and-loss" | "cash-flow";

/** Each report's route, the plain name the owner reads first, and the accounting name under it (spec §9). */
export const REPORT_NAMES: Record<StatementKind, { to: string; name: string; term: string }> = {
  "profit-and-loss": { to: "/reports/profit-and-loss", name: "What you earned and spent", term: "Profit & loss" },
  "balance-sheet": { to: "/reports/balance-sheet", name: "What you own and owe", term: "Balance sheet" },
  "cash-flow": { to: "/reports/cash-flow", name: "Where cash came from and went", term: "Cash flow" },
};

/** The three in the order Money lists them. */
export const REPORTS = (["profit-and-loss", "balance-sheet", "cash-flow"] as const).map((kind) => ({
  kind,
  ...REPORT_NAMES[kind],
}));
