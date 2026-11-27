import { and, eq } from "drizzle-orm";
import { bankTransactions, journalEntries, journalLines } from "../db/schema.ts";
import { normalizeDescription } from "../import/dedupe.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { firstMatchingRule, foldAccents, matchRule } from "./apply.ts";
import type { RuleMatch, RuleView } from "./rules.ts";

const STOP_WORDS = new Set([
  "THE",
  "AND",
  "FOR",
  "INC",
  "LLC",
  "LTD",
  "CORP",
  "COM",
  "WWW",
  "PAYMENT",
  "PMT",
  "TRANSFER",
  "FROM",
  "ONLINE",
  "BILL",
  "PAY",
  "USA",
]);

/** `CORNER BISTRO` → `Corner Bistro`. */
export const titleCase = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * The 1099 payee key (saved payee aliases, contractor totals, card-payment grouping): the first two words of the
 * normalized description. Import groups use `groupKey`; this one never changes, or saved aliases would re-key.
 */
export const payeeKey = (description: string): string =>
  normalizeDescription(description).split(" ").filter(Boolean).slice(0, 2).join(" ");

/** Words a bank puts before the payee's name (`WIRE IN`, `ACH DEBIT`, `CHECKCARD`, `RECURRING PAYMENT`…). */
export const BANK_PREFIX_WORDS: ReadonlySet<string> = new Set([
  "WIRE",
  "IN",
  "OUT",
  "ACH",
  "DEBIT",
  "CREDIT",
  "POS",
  "PURCHASE",
  "DEPOSIT",
  "ONLINE",
  "TRANSFER",
  "CHECKCARD",
  "CARD",
  "RECURRING",
  "PAYMENT",
  "CLIENT",
  "REFUND",
  "MOBILE",
  "EXTERNAL",
  "INCOMING",
  "OUTGOING",
  "FROM",
  "TO",
]);

/** A bank-prefix word or a run of digits (`CHECKCARD 110`). */
export const isPrefixWord = (w: string): boolean => BANK_PREFIX_WORDS.has(w) || /^\d+$/.test(w);

/**
 * How the import review groups payees and names a saved rule: accents folded, leading bank-prefix words and digit runs
 * skipped, then the first two words (`WIRE IN ACME CORP 0412` → `ACME CORP`). Only prefixes left: `payeeKey`.
 */
export function groupKey(description: string): string {
  const words = normalizeDescription(foldAccents(description)).split(" ").filter(Boolean);
  const start = words.findIndex((w) => !isPrefixWord(w));
  return start === -1 ? payeeKey(description) : words.slice(start, start + 2).join(" ");
}

/** The longest run of distinctive words (letters only, 3+ long, not a stop word), at least 4 characters. */
export function distinctiveRun(description: string): string {
  const words = normalizeDescription(description).split(" ").filter(Boolean);
  let best = "";
  let run: string[] = [];
  for (const w of [...words, ""]) {
    if (/^[A-Z]{3,}$/.test(w) && !STOP_WORDS.has(w)) {
      run.push(w);
      continue;
    }
    if (run.join(" ").length > best.length) best = run.join(" ");
    run = [];
  }
  return best.length >= 4 ? best : words.join(" ");
}

/**
 * A rule suggested from how an entry is categorized: its description's longest distinctive run, the direction of its
 * bank line, and its (largest) category. NOT_FOUND, NOT_A_BANK_ENTRY.
 */
export async function ruleFromCategorization(
  db: DbOrTx,
  companyId: string,
  entryId: string,
): Promise<{ suggested: { name: string; match: RuleMatch; ledgerId: string } }> {
  const [entry] = await db
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
  if (!entry) throw new NotFoundError(`Journal entry ${entryId} not found`);
  const lines = await db
    .select({ line: journalLines, bankDescription: bankTransactions.description })
    .from(journalLines)
    .leftJoin(bankTransactions, eq(bankTransactions.id, journalLines.bankTransactionId))
    .where(eq(journalLines.journalEntryId, entryId));
  const bank = lines.find((l) => l.line.bankTransactionId !== null);
  const abs = (c: Cents) => (c < 0n ? -c : c);
  const [category] = lines
    .filter((l) => l.line.bankTransactionId === null)
    .sort((a, b) => (abs(b.line.amountCents) > abs(a.line.amountCents) ? 1 : -1));
  if (!bank || !category) {
    throw new EntryValidationError("NOT_A_BANK_ENTRY", "Only a categorized bank entry can suggest a rule");
  }
  const run = distinctiveRun(bank.bankDescription ?? entry.description ?? "");
  const direction = bank.line.amountCents > 0n ? ("in" as const) : ("out" as const);
  return {
    suggested: {
      name: titleCase(run),
      match: { descriptionContains: [run], direction },
      ledgerId: category.line.ledgerId,
    },
  };
}

/** Suggests a category for rows that may not be in the books yet (the rules now; an AI suggester in Task 21). */
export interface CategorySuggester {
  id: string;
  suggest(
    rows: { description: string; amountCents: Cents }[],
  ): Promise<({ ledgerId: string; confidence: number; why: string } | null)[]>;
}

/** The rules as a suggester: the first matching rule's ledger, with full confidence. */
export function rulesSuggester(rules: readonly RuleView[]): CategorySuggester {
  return {
    id: "rules",
    async suggest(rows) {
      return rows.map((row) => {
        const hit = firstMatchingRule(rules, row);
        if (!hit) return null;
        return { ledgerId: hit.ledgerId, confidence: 1, why: `Rule "${hit.name}" matched "${matchRule(hit, row)}"` };
      });
    },
  };
}
