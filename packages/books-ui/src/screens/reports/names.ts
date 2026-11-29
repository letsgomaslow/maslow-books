import type { StatementKind } from "./ReportScreen";

/** Money's three reports: the plain name the owner reads first, the accounting name under it (spec §9). */
export const REPORTS: readonly { kind: StatementKind; to: string; name: string; term: string }[] = [
  { kind: "profit-and-loss", to: "/reports/profit-and-loss", name: "What you earned and spent", term: "Profit & loss" },
  { kind: "balance-sheet", to: "/reports/balance-sheet", name: "What you own and owe", term: "Balance sheet" },
  { kind: "cash-flow", to: "/reports/cash-flow", name: "Where cash came from and went", term: "Cash flow" },
];
