import {
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  ChartOfAccountsScreen,
  GeneralLedgerScreen,
  HomeScreen,
  InvoicesScreen,
  JournalEntriesScreen,
  PlaceholderScreen,
  ReportScreen,
  SettingsScreen,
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
      { path: "journal-entries", element: <JournalEntriesScreen /> },
      { path: "invoices", element: <InvoicesScreen /> },
      { path: "chart-of-accounts", element: <ChartOfAccountsScreen /> },
      { path: "settings", element: <SettingsScreen /> },
      { path: "reports", element: <Navigate to="/reports/balance-sheet" replace /> },
      { path: "*", element: <PlaceholderScreen title="Page not found" /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
