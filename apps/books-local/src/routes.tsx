import {
  AccountsScreen,
  AppShell,
  BooksApiProvider,
  CardPaymentsScreen,
  ChartOfAccountsScreen,
  ContractorsScreen,
  ForYourAccountant,
  GeneralLedgerScreen,
  HelpScreen,
  HomeScreen,
  ImportChooser,
  InvoicesScreen,
  JournalEntriesScreen,
  LockMonthScreen,
  MercuryComparisonScreen,
  MoneyOverview,
  NotFoundScreen,
  OnboardingFlow,
  PriorPeriodCorrectionsScreen,
  QuestionsScreen,
  QuickBooksFilesScreen,
  ReceiptsScreen,
  ReceiptUpload,
  ReconciliationScreen,
  ReportScreen,
  ReviewScreen,
  RulesScreen,
  SettingsScreen,
  StyleFromUrl,
  TasksScreen,
  TaxMappingScreen,
  TaxMoneyScreen,
  TaxSummaryScreen,
  TransactionsScreen,
  TrialBalanceScreen,
  WelcomeScreen,
  YearEndScreen,
} from "@maslow/books-ui";
import { createBrowserRouter, Navigate, Outlet, type RouteObject, useLocation } from "react-router";

function Root() {
  return (
    <BooksApiProvider baseUrl="/api">
      <StyleFromUrl />
      <Outlet />
    </BooksApiProvider>
  );
}

/** Sends an old address to its new one, keeping the query string (the period, filters) so no link breaks. */
function Redirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={{ pathname: to, search }} replace />;
}

function Shell() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

/** Screens inside the app shell; with no business at all the shell sends the user to `/welcome`. */
const shellRoutes: RouteObject[] = [
  { index: true, element: <HomeScreen /> },
  { path: "questions", element: <QuestionsScreen /> },
  { path: "money", element: <MoneyOverview /> },
  { path: "for-your-accountant", element: <ForYourAccountant /> },
  { path: "transactions", element: <TransactionsScreen /> },
  { path: "transactions/mercury-comparison", element: <MercuryComparisonScreen /> },
  { path: "accounts", element: <AccountsScreen /> },
  { path: "reconciliation", element: <ReconciliationScreen /> },
  { path: "import", element: <ImportChooser /> },
  { path: "import/:batchId", element: <ReviewScreen /> },
  { path: "receipts", element: <ReceiptsScreen /> },
  { path: "receipts/upload", element: <ReceiptUpload /> },
  { path: "cleanup-tasks", element: <TasksScreen /> },
  { path: "cleanup-tasks/card-payments", element: <CardPaymentsScreen /> },
  { path: "reports/balance-sheet", element: <ReportScreen kind="balance-sheet" /> },
  { path: "reports/profit-and-loss", element: <ReportScreen kind="profit-and-loss" /> },
  { path: "reports/cash-flow", element: <ReportScreen kind="cash-flow" /> },
  { path: "reports/general-ledger", element: <GeneralLedgerScreen /> },
  { path: "reports/trial-balance", element: <TrialBalanceScreen /> },
  { path: "reports/prior-period-corrections", element: <PriorPeriodCorrectionsScreen /> },
  { path: "reports/quickbooks-files", element: <QuickBooksFilesScreen /> },
  { path: "taxes/summary", element: <TaxSummaryScreen /> },
  { path: "taxes/mapping", element: <TaxMappingScreen /> },
  { path: "taxes/contractors", element: <ContractorsScreen /> },
  { path: "taxes/year-end", element: <YearEndScreen /> },
  { path: "taxes/tax-money", element: <TaxMoneyScreen /> },
  { path: "month-end/lock", element: <LockMonthScreen /> },
  { path: "help", element: <HelpScreen /> },
  { path: "journal-entries", element: <JournalEntriesScreen /> },
  { path: "invoices", element: <InvoicesScreen /> },
  { path: "chart-of-accounts", element: <ChartOfAccountsScreen /> },
  { path: "rules", element: <RulesScreen /> },
  { path: "settings", element: <SettingsScreen /> },
  // The setup wizard (the shell shows it without the left nav); with no step it resumes where setup left off.
  { path: "onboarding", element: <OnboardingFlow /> },
  { path: "onboarding/:step", element: <OnboardingFlow /> },
  { path: "reports", element: <Redirect to="/reports/profit-and-loss" /> },
  { path: "taxes", element: <Redirect to="/taxes/tax-money" /> },
  { path: "*", element: <NotFoundScreen /> },
];

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <Root />,
    children: [
      // Outside the shell: there is no business to show yet.
      { path: "welcome", element: <WelcomeScreen /> },
      { element: <Shell />, children: shellRoutes },
    ],
  },
];

export const router = createBrowserRouter(routes);
