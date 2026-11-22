import {
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  GeneralLedgerScreen,
  HomeScreen,
  PlaceholderScreen,
  ReportScreen,
  TasksScreen,
  TransactionsScreen,
  TrialBalanceScreen,
} from "@maslow/books-ui";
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

/** URL → placeholder screen, until its task lands (Task 11 replaces these elements). */
const screens: { path: string; title: string }[] = [
  { path: "journal-entries", title: "Journal entries" },
  { path: "invoices", title: "Invoices" },
  { path: "chart-of-accounts", title: "Chart of accounts" },
  { path: "settings", title: "Settings" },
];

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <Root />,
    children: [
      { index: true, element: <HomeScreen /> },
      { path: "transactions", element: <TransactionsScreen /> },
      { path: "cleanup-tasks", element: <TasksScreen /> },
      { path: "reports/balance-sheet", element: <ReportScreen kind="balance-sheet" /> },
      { path: "reports/profit-and-loss", element: <ReportScreen kind="profit-and-loss" /> },
      { path: "reports/cash-flow", element: <ReportScreen kind="cash-flow" /> },
      { path: "reports/general-ledger", element: <GeneralLedgerScreen /> },
      { path: "reports/trial-balance", element: <TrialBalanceScreen /> },
      ...screens.map((s) => ({ path: s.path, element: <PlaceholderScreen title={s.title} /> })),
      { path: "reports", element: <Navigate to="/reports/balance-sheet" replace /> },
      { path: "*", element: <PlaceholderScreen title="Page not found" /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
