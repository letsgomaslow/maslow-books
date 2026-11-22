import { AppShell, BOOKS_NAV, BooksApiProvider, PlaceholderScreen, TransactionsScreen } from "@maslow/books-ui";
import { createBrowserRouter, Navigate, Outlet, type RouteObject } from "react-router";

function Root() {
  return (
    <BooksApiProvider baseUrl="/api">
      <AppShell nav={BOOKS_NAV}>
        <Outlet />
      </AppShell>
    </BooksApiProvider>
  );
}

/** URL → placeholder screen, until its task lands (Tasks 9–11 replace these elements). */
const screens: { path: string; title: string }[] = [
  { path: "cleanup-tasks", title: "Cleanup tasks" },
  { path: "journal-entries", title: "Journal entries" },
  { path: "invoices", title: "Invoices" },
  { path: "reports/balance-sheet", title: "Balance sheet" },
  { path: "reports/profit-and-loss", title: "Profit & loss" },
  { path: "reports/cash-flow", title: "Cash flow" },
  { path: "reports/general-ledger", title: "General ledger" },
  { path: "reports/trial-balance", title: "Trial balance" },
  { path: "chart-of-accounts", title: "Chart of accounts" },
  { path: "settings", title: "Settings" },
];

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <Root />,
    children: [
      { index: true, element: <PlaceholderScreen title="Home" /> },
      { path: "transactions", element: <TransactionsScreen /> },
      ...screens.map((s) => ({ path: s.path, element: <PlaceholderScreen title={s.title} /> })),
      { path: "reports", element: <Navigate to="/reports/balance-sheet" replace /> },
      { path: "*", element: <PlaceholderScreen title="Page not found" /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
