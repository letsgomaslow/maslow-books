// Public surface of @maslow/books-ui. Never import @maslow/books-core here: its runtime (PGlite) must not
// reach the browser bundle (ruling R3).

export {
  ApiError,
  type BooksClient,
  createBooksClient,
  type DownloadedFile,
  toQuery,
  type UploadFile,
  uploadType,
} from "./api/client";
export * from "./api/hooks";
export {
  BooksApiProvider,
  type BooksApiProviderProps,
  COMPANY_STORAGE_KEY,
  type CompanyContextValue,
  createBooksQueryClient,
  DEMO_MODE_STORAGE_KEY,
  type LeaveGuard,
  pickCompany,
  useBooksApi,
  useCompany,
  useOptionalCompany,
} from "./api/provider";
export type * from "./api/types";
export { Badge, type BadgeProps, type BadgeTone } from "./components/Badge";
export { Button, type ButtonProps, type ButtonVariant } from "./components/Button";
export { Checklist, type CoachChecklistItem, type CoachChecklistState } from "./components/coach/Checklist";
export { CtaCard, type CtaCardProps } from "./components/coach/CtaCard";
export { FigureTile, type FigureTileProps } from "./components/coach/FigureTile";
export { Fold, type FoldProps } from "./components/coach/Fold";
export { Panel, type PanelProps } from "./components/coach/Panel";
export { Term } from "./components/coach/Term";
export { DataGrid, type DataGridApi, type DataGridProps, type GridColumn, type GridSort } from "./components/DataGrid";
export { Dialog, type DialogProps } from "./components/Dialog";
export { EmptyState, type EmptyStateProps } from "./components/EmptyState";
export { ErrorAlert } from "./components/ErrorAlert";
export { focusableIn, useFocusHeadingOnClose, useFocusTrap } from "./components/focus";
export { HelpTerm } from "./components/HelpTerm";
export { Icon, type IconName } from "./components/icons";
export { LedgerPicker, type LedgerPickerProps, ledgerLabel } from "./components/LedgerPicker";
export { SidePanel, type SidePanelProps, useSidePanelParam } from "./components/SidePanel";
export { AppShell, type AppShellProps, MIRROR_BANNER } from "./components/shell/AppShell";
export { BottomTabs } from "./components/shell/BottomTabs";
export { CoachHeader, type CoachHeaderProps, MainTabs } from "./components/shell/CoachHeader";
export { CompanySwitcher, companyLabel } from "./components/shell/CompanySwitcher";
export { CreateBusinessDialog, defaultBooksStart } from "./components/shell/CreateBusinessDialog";
export { COMPANY_ID_PARAMS, useSwitchCompany, withoutCompanyIds } from "./components/shell/companySwitch";
export { DEMO_BANNER, DemoBanner } from "./components/shell/DemoBanner";
export { type DemoMode, useDemoMode } from "./components/shell/demoMode";
export {
  type AreaId,
  activeArea,
  activeNavItem,
  areaPages,
  COACH_AREAS,
  type CoachArea,
  type NavItem,
} from "./components/shell/nav";
export { type DemoOpener, OpenDemoAction, ResetDemoDialog, useDemoOpener } from "./components/shell/OpenDemoAction";
export { PageHeader, type PageHeaderProps } from "./components/shell/PageHeader";
export { PeriodPicker, type PeriodPickerProps } from "./components/shell/PeriodPicker";
export {
  DEFAULT_PRESET,
  type Period,
  type PeriodKind,
  type PeriodPreset,
  periodKind,
  presetPeriod,
  usePeriod,
  usePeriodSearch,
  useUrlPeriod,
} from "./components/shell/period";
export {
  type BooksStyle,
  STYLE_STORAGE_KEY,
  StyleFromUrl,
  setBooksStyle,
  useBooksStyle,
} from "./components/shell/style";
export { type QuestionsSummary, useQuestionsCount, useQuestionsSummary } from "./components/shell/useQuestionsCount";
export { type TabItem, Tabs, type TabsProps } from "./components/Tabs";
export { type ToastAction, ToastProvider, type ToastTone, useToast } from "./components/Toast";
export { BANK_CONNECTION_NAME } from "./format/bankName";
export * from "./format/date";
export { type CentsInput, formatCents, parseDecimalCents, sumCents, toBigCents } from "./format/money";
export { type ErrorFix, type PlainError, type PlainErrorContext, plainError } from "./format/plainError";
export { GLOSSARY, type GlossaryEntry, type GlossaryMeaning, glossaryEntry } from "./help/glossary";
export { findRetiredWords } from "./help/retired";
export { ForYourAccountant } from "./screens/accountant/ForYourAccountant";
export { QuickBooksFilesScreen } from "./screens/accountant/QuickBooksFilesScreen";
export { AccountForm, type AccountFormProps, KIND_LABELS } from "./screens/accounts/AccountForm";
export { AccountsScreen, accountType } from "./screens/accounts/AccountsScreen";
export {
  fixButtonText,
  fixLockedText,
  StartingBalanceFixOffer,
  type StartingBalanceFixOfferProps,
} from "./screens/accounts/StartingBalanceFixOffer";
export { ChartOfAccountsScreen } from "./screens/chart/ChartOfAccountsScreen";
export { HelpScreen } from "./screens/help/HelpScreen";
export { HomeScreen } from "./screens/home/HomeScreen";
export { ImportChooser } from "./screens/imports/ImportChooser";
export { ImportHistory } from "./screens/imports/ImportHistory";
export { ReviewScreen } from "./screens/imports/ReviewScreen";
export { InvoicesScreen } from "./screens/invoices/InvoicesScreen";
export { JournalEntriesScreen } from "./screens/journal/JournalEntriesScreen";
export { MoneyOverview } from "./screens/money/MoneyOverview";
export { LockMonthScreen } from "./screens/month-end/LockMonthScreen";
export { NotFoundScreen } from "./screens/NotFoundScreen";
export { GettingStartedCard, gettingStartedKey } from "./screens/onboarding/GettingStartedCard";
export { OnboardingFlow } from "./screens/onboarding/OnboardingFlow";
export { WelcomeScreen } from "./screens/onboarding/WelcomeScreen";
export { QuestionsScreen } from "./screens/questions/QuestionsScreen";
export { ReceiptCard } from "./screens/receipts/ReceiptCard";
export { ReceiptsScreen } from "./screens/receipts/ReceiptsScreen";
export { NO_RECEIPT_PROVIDER_NOTE, ReceiptUpload, receiptProviderOn } from "./screens/receipts/ReceiptUpload";
export { matchLabel, receiptStatusText } from "./screens/receipts/text";
export { ReconciliationScreen } from "./screens/reconciliation/ReconciliationScreen";
export { GeneralLedgerScreen } from "./screens/reports/GeneralLedgerScreen";
export { PriorPeriodCorrectionsScreen } from "./screens/reports/PriorPeriodCorrectionsScreen";
export { ReportScreen, type ReportScreenProps, type StatementKind } from "./screens/reports/ReportScreen";
export { TrialBalanceScreen } from "./screens/reports/TrialBalanceScreen";
export { RuleForm, type RuleFormProps } from "./screens/rules/RuleForm";
export { RulesScreen } from "./screens/rules/RulesScreen";
export { CloseDialog, type CloseDialogProps } from "./screens/settings/CloseDialog";
export { AccountMapping } from "./screens/settings/mercury/AccountMapping";
export { FillFromMercuryDialog } from "./screens/settings/mercury/FillFromMercuryDialog";
export { connectionText, MercurySection } from "./screens/settings/mercury/MercurySection";
export { SettingsScreen } from "./screens/settings/SettingsScreen";
export { CardPaymentsScreen } from "./screens/tasks/CardPaymentsScreen";
export { CorrectionDialog, type CorrectionDialogProps } from "./screens/tasks/CorrectionDialog";
export { TasksScreen } from "./screens/tasks/TasksScreen";
export { ContractorsScreen, dueSentence } from "./screens/taxes/ContractorsScreen";
export { Disclaimer } from "./screens/taxes/Disclaimer";
export { MaskedTin, type MaskedTinProps } from "./screens/taxes/MaskedTin";
export {
  MASKED_TAX_IDS_NOTE,
  PackageButton,
  PackageDialog,
  type PackageDialogProps,
} from "./screens/taxes/PackageDialog";
export { PayeeCandidates } from "./screens/taxes/PayeeCandidates";
export { PayeePanel } from "./screens/taxes/PayeePanel";
export { contractorStatus } from "./screens/taxes/payeeDraft";
export { TaxMappingScreen } from "./screens/taxes/TaxMappingScreen";
export { TaxMoneyScreen } from "./screens/taxes/TaxMoneyScreen";
export { TaxSummaryScreen } from "./screens/taxes/TaxSummaryScreen";
export { defaultTaxYear, TaxYearPicker, type TaxYearPickerProps, taxYears } from "./screens/taxes/TaxYearPicker";
export { YearEndScreen } from "./screens/taxes/YearEndScreen";
export { MercuryComparisonScreen } from "./screens/transactions/MercuryComparisonScreen";
export { TransactionsScreen } from "./screens/transactions/TransactionsScreen";
