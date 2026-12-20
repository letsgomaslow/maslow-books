/**
 * The bank-file (OFX) extractor for one account: reads the file, picks the statement block for the chosen account
 * (ruling R5), says which account the block belongs to, and takes the beginning balance from the books (R4). It
 * writes nothing: `createBatch` remembers the account, inside its own transaction (R6).
 */
import type { DbOrTx } from "../../ledger/audit.ts";
import { type ImportAccount, loadImportAccount } from "../batch-data.ts";
import { ledgerBalanceBefore } from "../gate.ts";
import type { Extract as ExtractFn, ExtractResult, StatementBalances, StatementKind } from "../types.ts";
import { confirmedAccountOf, ofxAcctKey } from "./accounts.ts";
import * as words from "./messages.ts";
import { type OfxBlock, readOfx } from "./read.ts";

/** A block with an account number, its key, and the account the key is confirmed for (if any). */
interface Candidate {
  block: OfxBlock & { acctId: string };
  key: string;
  confirmedFor: string | null;
}

type Refusal = Extract<ExtractResult, { kind: "unrecognized" | "unreadable" }>;
type Picked = { candidate: Candidate } | { refusal: Refusal };

const refuse = (reason: string): { refusal: Refusal } => ({ refusal: { kind: "unrecognized", reason } });

const hasAccount = (b: OfxBlock): b is OfxBlock & { acctId: string } => b.acctId !== null;

/** "••5678 (checking)": how a block is listed when the file holds several accounts. */
function listed(c: Candidate): string {
  const type = c.block.acctType?.toLowerCase() ?? (c.block.kind === "card" ? "credit card" : "bank account");
  return `••${c.block.last4 ?? ""} (${type})`;
}

/**
 * R14 and R5: no usable block of the chosen kind — the bank's error, a statement of that kind that doesn't say which
 * account it is for, or a file of the other kind only.
 */
function noneOfKind(blocks: OfxBlock[], kind: StatementKind): Refusal {
  const ofKind = blocks.filter((b) => b.kind === kind);
  const error = ofKind.find((b) => b.error !== null)?.error;
  if (error) return { kind: "unreadable", reason: error };
  if (ofKind.length > 0) return { kind: "unrecognized", reason: words.NO_ACCOUNT_NUMBER };
  return { kind: "unrecognized", reason: kind === "bank" ? words.CARD_FILE : words.BANK_FILE };
}

/** The first account that appears twice among `same` (R5 step 0), by key; one pass. */
function repeated(same: Candidate[]): Candidate | undefined {
  const seen = new Set<string>();
  for (const c of same) {
    if (seen.has(c.key)) return c;
    seen.add(c.key);
  }
  return undefined;
}

/** The blocks of the chosen kind with an account number, keyed (R7); nothing is looked up yet. */
function keyedOfKind(blocks: OfxBlock[], kind: StatementKind): Candidate[] {
  return blocks
    .filter((b) => b.kind === kind)
    .filter(hasAccount)
    .map((block) => ({ block, key: ofxAcctKey(block.kind, block.acctId), confirmedFor: null }));
}

/** Each candidate with the account its key is confirmed for (the reader caps the blocks, so this stays small). */
async function confirmed(db: DbOrTx, companyId: string, same: Candidate[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const c of same) out.push({ ...c, confirmedFor: await confirmedAccountOf(db, companyId, c.key) });
  return out;
}

/** R5 steps 3–5: pick from the blocks not confirmed for another account. */
async function pickFrom(db: DbOrTx, companyId: string, account: ImportAccount, same: Candidate[]): Promise<Picked> {
  const remaining = same.filter((c) => c.confirmedFor === null || c.confirmedFor === account.id);
  const elsewhere = same.find((c) => c.confirmedFor !== null && c.confirmedFor !== account.id);
  if (remaining.length === 0 && elsewhere?.confirmedFor) {
    const other = await loadImportAccount(db, companyId, elsewhere.confirmedFor);
    return refuse(words.fileIsFor(other.name, elsewhere.block.last4 ?? ""));
  }
  const own = remaining.find((c) => c.confirmedFor === account.id);
  if (own) return { candidate: own };
  const last4 = account.last4?.trim().toUpperCase() ?? "";
  const matching = last4 === "" ? [] : remaining.filter((c) => c.block.acctId.endsWith(last4));
  const [match] = matching;
  if (matching.length === 1 && match) return { candidate: match };
  const [only] = remaining;
  if (remaining.length === 1 && only) return { candidate: only };
  return refuse(words.holdsAccounts(remaining.map(listed)));
}

/** R5: the block for the chosen account, or why the file can't be brought into it. */
async function pickBlock(
  db: DbOrTx,
  companyId: string,
  account: ImportAccount,
  blocks: OfxBlock[],
  kind: StatementKind,
) {
  const same = keyedOfKind(blocks, kind);
  if (same.length === 0) return { refusal: noneOfKind(blocks, kind) };
  const twice = repeated(same);
  if (twice) return refuse(words.sameAccountTwice(twice.block.last4 ?? ""));
  return pickFrom(db, companyId, account, await confirmed(db, companyId, same));
}

/** The calendar day before `date` (`YYYY-MM-DD`). */
const dayBefore = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * R4: the block's balances with the beginning taken from the books (statement terms, every line dated before
 * `periodStart`), only when the bank's ending is usable and the block doesn't start mid-day (the reader leaves the
 * ending null in every other case). Never `ending ∓ Σ rows`, so a file missing a row comes out "Off by".
 */
async function balancesOf(db: DbOrTx, companyId: string, account: ImportAccount, block: OfxBlock) {
  const balances: StatementBalances = { ...block.balances };
  const warnings = [...block.warnings];
  const { periodStart, endingCents } = balances;
  if (endingCents === null || periodStart === null || block.startsMidDay) {
    return { balances: { ...balances, beginningCents: null, endingCents: null }, warnings };
  }
  balances.beginningCents = await ledgerBalanceBefore(db, companyId, account.ledgerId, periodStart, block.kind);
  warnings.push(words.beginningFromBooks(dayBefore(periodStart)));
  return { balances, warnings };
}

/** The picked block as statement rows, with the beginning balance from the books (R4). */
async function rowsResult(
  db: DbOrTx,
  companyId: string,
  candidate: Candidate,
  account: ImportAccount,
): Promise<ExtractResult> {
  const { block, key, confirmedFor } = candidate;
  if (block.currency !== "USD") return { kind: "unrecognized", reason: words.notDollars(block.currency) };
  const check = confirmedFor === account.id ? [] : [words.checkAccount(block.last4 ?? "", account.name)];
  const { balances, warnings } = await balancesOf(db, companyId, account, block);
  return {
    kind: "rows",
    extractor: "ofx",
    ofxAccount: { key, last4: block.last4, acctType: block.acctType },
    rows: block.rows,
    balances,
    warnings,
    mustAcknowledge: [...check, ...block.mustAcknowledge],
  };
}

/**
 * Same shape as csvExtractor(db, companyId, sourceAccountId) (CORE/import/csv/profiles.ts): no actor, it writes
 * nothing; createBatch writes the profile and its audit row with its own actor (R6).
 */
export function ofxExtractor(db: DbOrTx, companyId: string, sourceAccountId: string): ExtractFn {
  return async (bytes, ctx): Promise<ExtractResult> => {
    const file = readOfx(bytes);
    if (file.kind !== "ok") return file;
    const account = await loadImportAccount(db, companyId, sourceAccountId);
    const picked = await pickBlock(db, companyId, account, file.blocks, ctx.statementKind);
    return "refusal" in picked ? picked.refusal : rowsResult(db, companyId, picked.candidate, account);
  };
}
