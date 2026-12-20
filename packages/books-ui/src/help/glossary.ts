// The words the app uses, one per thing (spec §5.3). Help, the ? popovers and the plain-words guard all read this
// list, so the screens, Help and the guard can't disagree. No imports: books-core's guard test reads it too.

/** What a glossary word means; the 1099 entry reads its threshold from core, so it takes it as an argument. */
export type GlossaryMeaning = string | ((ctx: { necThreshold: string; year: number }) => string);

export interface GlossaryEntry {
  /** A slug: Help links to `#words-{id}`. */
  id: string;
  term: string;
  meaning: GlossaryMeaning;
  /** What the owner's CPA may call it. */
  cpaWord?: string;
  /** Words this one replaces on owner screens, lower-cased, plurals named (whole-word matching misses them). */
  retired?: string[];
  seeAlso?: string[];
}

/** Every glossary word, in the order Help lists them: spec §5.3's table, then the words it adds below the table. */
export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    id: "category",
    term: "Category",
    meaning: "The bucket a transaction is sorted into; your CPA sees these on your reports",
    cpaWord: "ledger account",
    retired: ["ledger", "ledgers", "ledger account", "ledger accounts"],
    seeAlso: ["categories"],
  },
  {
    id: "categories",
    term: "Categories",
    meaning: "Your full list of categories",
    retired: ["chart of accounts"],
    seeAlso: ["category"],
  },
  {
    id: "bank-and-card-accounts",
    term: "Bank & card accounts",
    meaning: "The real accounts your money moves through",
  },
  {
    id: "accounting-view",
    term: "Accounting view",
    meaning: "How a transaction is recorded behind the scenes, for your CPA",
    // Debit and credit are gone from owner screens; they live on only inside Accounting view.
    retired: ["journal entry", "journal entries", "debit", "debits", "credit", "credits"],
  },
  {
    id: "starting-balance",
    term: "Starting balance",
    meaning: "What the account held the day your books start; it's on your first statement",
    retired: ["opening balance", "opening balances"],
  },
  {
    id: "matches-your-statement",
    term: "Matches your statement",
    meaning: "The file's starting balance plus its transactions equals its ending balance",
    retired: ["tie-out", "tie-outs", "tie out", "ties out", "tied out"],
  },
  {
    id: "check-against-the-bank",
    term: "Check against the bank",
    meaning: "Comparing your books with the bank's statement for a month",
    cpaWord: "reconciliation",
    retired: ["reconcile", "reconciles", "reconciling", "reconciliation", "reconciliations"],
    seeAlso: ["matches-the-bank"],
  },
  {
    id: "matches-the-bank",
    term: "Matches the bank",
    meaning: "Your books and the bank's statement agree for that month; if they don't, it says Doesn't match the bank",
    retired: ["reconciled", "unreconciled"],
    seeAlso: ["check-against-the-bank"],
  },
  {
    id: "add",
    term: "Add",
    meaning: "Put transactions into your books",
    retired: ["posted"],
  },
  {
    id: "waiting-for-your-ok",
    term: "Waiting for your OK",
    meaning: "New transactions the app has sorted, waiting for you to approve",
    retired: ["staged", "in review", "held batch", "held batches"],
  },
  {
    id: "transfers-that-dont-match-up",
    term: "Transfers that don't match up",
    meaning: "Money that left one account but hasn't arrived in another",
    retired: ["clearing balance", "clearing balances", "clearing account", "clearing accounts"],
  },
  {
    id: "to-fix",
    term: "To fix",
    meaning: "Things the app found that need a decision from you",
    retired: ["cleanup task", "cleanup tasks"],
  },
  {
    id: "wrap-up",
    term: "Wrap up",
    meaning: "The monthly job: check against the bank, answer what's left, then lock the month",
    seeAlso: ["lock"],
  },
  {
    id: "lock",
    term: "Lock",
    meaning: "Stops accidental changes to a finished month",
    cpaWord: "close the period",
    retired: ["closed period", "closed periods", "close books", "close the books", "close the period", "month close"],
    seeAlso: ["unlock", "fix-in-a-later-month"],
  },
  {
    id: "unlock",
    term: "Unlock",
    meaning: "Opens a locked month so it can be changed again",
    retired: ["reopen period"],
    seeAlso: ["lock"],
  },
  {
    id: "fix-in-a-later-month",
    term: "Fix in a later month",
    meaning: "Corrects a locked month by adding the fix to the first open day, so the locked month stays as it was",
    cpaWord: "prior-period correction",
    retired: [
      "correcting entry",
      "correcting entries",
      "prior-period entry",
      "prior-period entries",
      "post a correction",
      "post correcting entry",
    ],
    seeAlso: ["lock"],
  },
  {
    id: "tax-category",
    term: "Tax category",
    meaning: "Where a category goes on your tax return",
    retired: ["unmapped", "tax line", "tax lines"],
    seeAlso: ["category"],
  },
  {
    id: "months-of-cash-left",
    term: "Months of cash left",
    meaning: "How long your cash would last if money kept going out as it has; Cash is growing when more comes in",
    retired: ["cash coverage", "not burning", "monthly build"],
  },
  {
    id: "what-you-own",
    term: "What you own",
    meaning: "The business's cash and anything else it owns",
    cpaWord: "assets",
  },
  {
    id: "money-you-owe",
    term: "Money you owe",
    meaning: "Card balances, loans and bills the business still has to pay",
    cpaWord: "liabilities",
  },
  {
    id: "owner-money",
    term: "Owner money",
    meaning: "What the owners put in and the profit kept in the business, less what they took out",
    cpaWord: "equity",
  },
  {
    id: "tax-id",
    term: "Tax ID",
    meaning: "The number the IRS knows a person or business by, such as an SSN or EIN",
    retired: ["tin", "tins"],
    seeAlso: ["w-9"],
  },
  {
    id: "w-9",
    term: "W-9",
    meaning: "The form with a contractor's tax ID",
    seeAlso: ["tax-id", "1099"],
  },
  {
    id: "package-for-your-cpa",
    term: "Package for your CPA",
    meaning: "One file to email your tax professional",
    retired: ["cpa package", "cpa packages"],
    seeAlso: ["send-to-my-cpa"],
  },
  {
    id: "business",
    term: "Business",
    meaning: "The business whose books you're keeping",
    retired: ["company", "companies"],
  },
  {
    id: "sync",
    term: "Sync",
    meaning: "Bring in new transactions and statements from your bank",
  },
  {
    id: "bank-file",
    term: "Bank's QuickBooks file",
    meaning:
      "The download your bank offers for QuickBooks or Quicken (.qbo, .qfx or .ofx), with the bank's own id for each transaction",
    cpaWord: "OFX / Web Connect file",
  },
  {
    id: "needs-you",
    term: "Needs you",
    meaning: "The list on Questions of things waiting for a decision from you",
    seeAlso: ["waiting-for-your-ok", "to-fix"],
  },
  {
    id: "rule",
    term: "Rule",
    meaning: "Tells the app which category to give transactions that match, so you don't have to each time",
    seeAlso: ["category"],
  },
  {
    id: "receipt",
    term: "Receipt",
    meaning: "A photo or file of a purchase, kept with its transaction",
  },
  {
    id: "1099",
    term: "1099",
    meaning: ({ necThreshold, year }) => `The form you send a contractor you paid ${necThreshold} or more in ${year}`,
    seeAlso: ["w-9", "send-to-my-cpa"],
  },
  {
    id: "send-to-my-cpa",
    term: "Send to your accountant",
    meaning: "Shows what's done and what's left for the year, and makes the package for your CPA",
    retired: ["send to my cpa"],
    seeAlso: ["package-for-your-cpa"],
  },
  {
    id: "files-for-quickbooks",
    term: "Files for QuickBooks",
    meaning: "Your categorized transactions as files your accountant can bring into QuickBooks",
    cpaWord: "IIF and journal-entry CSV",
    seeAlso: ["package-for-your-cpa"],
  },
  {
    id: "local-model",
    term: "Local model",
    meaning: "An AI that runs on this Mac (Ollama or LM Studio), so your files stay on this computer",
    cpaWord: "local LLM",
  },
];

/** The glossary entry `id`; throws on an unknown id (a typo in a ? popover). */
export function glossaryEntry(id: string): GlossaryEntry {
  const entry = GLOSSARY.find((e) => e.id === id);
  if (!entry) throw new Error(`No glossary entry "${id}"`);
  return entry;
}
