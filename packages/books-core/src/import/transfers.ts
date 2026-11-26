import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { classOf } from "../accounts/source-accounts.ts";
import { CARD_PAYABLE_LEDGER_SQL, CLEARING_LEDGER_SQL } from "../cleanup/detectors.ts";
import { businessDaysBetween } from "../dates.ts";
import { importBatches, importRows, ledgers, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx, Tx } from "../ledger/audit.ts";
import { loadCompany } from "../ledger/company-state.ts";
import { isLocked } from "../ledger/entry-validation.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import type { BatchRecord, RowRecord } from "./batch-data.ts";
import { bookedCentsSql } from "./booked-cents.ts";
import { ImportBatchError } from "./errors.ts";
import { chosenByUser, type TransferCounterpart, type TransferKind, type TransferProposal } from "./types.ts";

type JsonProposal = Omit<TransferProposal, "counterpart"> & {
  counterpart: Omit<TransferCounterpart, "amountCents"> & { amountCents: string };
};

/** What a row's `transfer` column holds: the proposal (cents as a string), whether the user chose it, and posting data. */
export interface StoredTransfer {
  userSet: boolean;
  /** Null with `userSet`: the user removed the proposal, and it is not proposed again. */
  proposal: JsonProposal | null;
  clearingLedgerId: string | null;
  /** The counterpart's bank transaction (posted or existing counterparts). */
  bankTransactionId: string | null;
  /** The existing entry a card payment repoints (existing counterparts). */
  entryId: string | null;
}

export const storedTransfer = (r: Pick<RowRecord, "transfer">): StoredTransfer | null =>
  (r.transfer as StoredTransfer | null) ?? null;

export function proposalOf(r: Pick<RowRecord, "transfer">): TransferProposal | null {
  const p = storedTransfer(r)?.proposal;
  if (!p) return null;
  return { ...p, counterpart: { ...p.counterpart, amountCents: BigInt(p.counterpart.amountCents) } };
}

interface Ledger {
  id: string;
  name: string;
}

async function ledgerWhere(tx: DbOrTx, companyId: string, where: ReturnType<typeof eq>): Promise<Ledger | null> {
  const [hit] = await tx
    .select({ id: ledgers.id, name: ledgers.name })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), where));
  return hit ?? null;
}

/** cardPayment: Credit Card Payments in Transit (purpose, else 19300), else the own-transfer ledger; ownTransfer: 19000. */
export async function clearingLedger(tx: DbOrTx, companyId: string, kind: TransferKind): Promise<Ledger | null> {
  const own = async () =>
    (await ledgerWhere(tx, companyId, eq(ledgers.requiredPurpose, "accountTransfers"))) ??
    (await ledgerWhere(tx, companyId, eq(ledgers.sortCode, "19000")));
  if (kind === "ownTransfer") return own();
  return (
    (await ledgerWhere(tx, companyId, eq(ledgers.requiredPurpose, "cardPaymentsInTransit"))) ??
    (await ledgerWhere(tx, companyId, eq(ledgers.sortCode, "19300"))) ??
    own()
  );
}

/** The clearing ledger a transfer of `kind` posts to; `MISSING_CLEARING_LEDGER` when the chart has none. */
export async function findClearingLedger(tx: DbOrTx, companyId: string, kind: TransferKind): Promise<string> {
  const hit = await clearingLedger(tx, companyId, kind);
  if (!hit) {
    throw new ImportBatchError(
      "MISSING_CLEARING_LEDGER",
      "Add a Transfers Between Accounts ledger (19000) from the Chart of accounts to match transfers",
    );
  }
  return hit.id;
}

/** A side that can pair: a staged row, a posted bank transaction on a clearing ledger, or an existing payable entry. */
export interface TransferNode {
  key: string;
  type: TransferCounterpart["type"];
  id: string;
  accountId: string;
  date: string;
  amountCents: Cents;
  description: string;
  bankTransactionId: string | null;
  entryId: string | null;
  /** Posted: the clearing ledger its entry uses. Existing: the card liability ledger its line is on. */
  ledger: Ledger | null;
  locked: boolean;
  /**
   * A posted bank transaction that is history: no import booked it (the Mercury export), or another account's leg
   * already nets it on clearing. Proposed, never confirmed automatically.
   */
  history: boolean;
  /** Why it is history: no import booked it (`export`), or another account's leg nets it (`netted`). */
  historySource: "export" | "netted" | null;
  /** Staged rows: the user's chosen counterpart key, null when the user removed the proposal, else undefined. */
  fixed?: string | null;
  /** The Mercury id (a synced row's `bankRef`, a posted transaction's banking id); null for files. */
  bankRef: string | null;
  /** Mercury ids the bank links to this side (`relatedTransactions`). */
  related: string[];
}

interface Account {
  name: string;
  card: boolean;
  last4: string | null;
}

export interface TransferEdge {
  a: TransferNode;
  b: TransferNode;
  kind: TransferKind;
  score: number;
  fixed: boolean;
  /** Mercury itself links the two sides: preferred over any other candidate, and scored 1. */
  linked: boolean;
}

export interface TransferGraph {
  nodes: Map<string, TransferNode>;
  edges: TransferEdge[];
  accounts: Map<string, Account>;
  clearing: Record<TransferKind, Ledger | null>;
}

const keyOf = (c: Pick<TransferCounterpart, "type" | "id">): string =>
  `${c.type === "staged" ? "row" : c.type === "posted" ? "bt" : "entry"}:${c.id}`;

async function loadAccounts(tx: Tx, companyId: string): Promise<Map<string, Account>> {
  const rows = await tx
    .select({ a: sourceAccounts, fat: ledgers.financialAccountType })
    .from(sourceAccounts)
    .leftJoin(ledgers, eq(ledgers.id, sourceAccounts.ledgerId))
    .where(eq(sourceAccounts.companyId, companyId));
  return new Map(
    rows.map(({ a, fat }) => [a.id, { name: a.name, card: classOf(a.kind, fat) === "card", last4: a.last4 }]),
  );
}

/** Rows that may still post as themselves: new, or a probable duplicate the user decided to post. */
const pairable = (r: RowRecord): boolean =>
  !r.excluded &&
  r.decision !== "skip" &&
  (r.status === "new" || (r.status === "probableDuplicate" && r.decision === "post"));

function stagedNode(r: RowRecord, accountId: string): TransferNode {
  const stored = storedTransfer(r);
  const fixed = stored?.userSet ? (stored.proposal ? keyOf(stored.proposal.counterpart) : null) : undefined;
  return {
    key: `row:${r.id}`,
    type: "staged",
    id: r.id,
    accountId,
    date: r.date,
    amountCents: r.amountCents,
    description: r.description,
    bankTransactionId: null,
    entryId: null,
    ledger: null,
    locked: false,
    history: false,
    historySource: null,
    fixed,
    bankRef: r.bankRef,
    related: (r.relatedRefs as string[] | null) ?? [],
  };
}

/** Every pairable row staged in the company (`rows`, in memory, stand in for the batch's own stored rows). */
async function stagedNodes(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<TransferNode[]> {
  const others = await tx
    .select({ row: importRows, accountId: importBatches.sourceAccountId })
    .from(importRows)
    .innerJoin(importBatches, eq(importBatches.id, importRows.batchId))
    .where(
      and(
        eq(importBatches.companyId, batch.companyId),
        eq(importBatches.status, "staged"),
        ne(importBatches.id, batch.id),
      ),
    );
  const nodes = [
    ...others.filter((o) => pairable(o.row)).map((o) => stagedNode(o.row, o.accountId)),
    ...rows.filter(pairable).map((r) => stagedNode(r, batch.sourceAccountId)),
  ];
  await followPostedChoices(tx, nodes);
  return nodes;
}

/**
 * A chosen counterpart that was a staged row and has since posted is now its bank transaction (`bt:`): the owner's
 * pairing holds whichever side posts first (final review A I2).
 */
async function followPostedChoices(tx: Tx, nodes: TransferNode[]): Promise<void> {
  const ids = nodes.flatMap((n) => (n.fixed?.startsWith("row:") ? [n.fixed.slice(4)] : []));
  if (ids.length === 0) return;
  const posted = await tx
    .select({ id: importRows.id, bt: importRows.postedBankTransactionId })
    .from(importRows)
    .where(and(inArray(importRows.id, ids), isNotNull(importRows.postedBankTransactionId)));
  const btOf = new Map(posted.map((p) => [`row:${p.id}`, `bt:${p.bt}`]));
  for (const n of nodes) if (n.fixed) n.fixed = btOf.get(n.fixed) ?? n.fixed;
}

/** A posted side keeps the pairing the owner chose on its import row before it posted (its counterpart's key). */
async function carryPostedChoices(tx: Tx, nodes: TransferNode[]): Promise<void> {
  const ids = nodes.flatMap((n) => (n.type === "posted" && n.bankTransactionId ? [n.bankTransactionId] : []));
  if (ids.length === 0) return;
  const rows = await tx
    .select({ bt: importRows.postedBankTransactionId, transfer: importRows.transfer })
    .from(importRows)
    .where(inArray(importRows.postedBankTransactionId, ids));
  const chosen = new Map<string, string>();
  for (const r of rows) {
    const stored = storedTransfer(r);
    if (r.bt && stored?.userSet && stored.proposal) chosen.set(`bt:${r.bt}`, keyOf(stored.proposal.counterpart));
  }
  for (const n of nodes) n.fixed = chosen.get(n.key) ?? n.fixed;
}

interface Window {
  from: string;
  to: string;
}

const UNMATCHED_BT = sql`not exists (select 1 from transfer_matches m
  where m.from_bank_transaction_id = bt.id or m.to_bank_transaction_id = bt.id)`;

type BookedRow = {
  bt_id: string;
  account_id: string;
  cents: string;
  description: string | null;
  date: string;
  entry_id: string;
  ledger_id: string;
  ledger_name: string;
  batch_id: string | null;
  netted: boolean;
  bank_ref: string | null;
  related: string[] | null;
};

/**
 * The clearing line `l` (bank transaction `bt`, entry `e`) is already netted: another account's bank-feed entry
 * within 9 days puts the opposite, equal amount on the same clearing ledger (a transfer booked whole, unmatched).
 */
const NETTED_SQL = sql`exists (
  select 1 from journal_lines l2
  join journal_entries e2 on e2.id = l2.journal_entry_id
  join journal_lines bl2 on bl2.journal_entry_id = e2.id and bl2.bank_transaction_id is not null
  join bank_transactions bt2 on bt2.id = bl2.bank_transaction_id
  where l2.ledger_id = l.ledger_id and l2.bank_transaction_id is null and l2.amount_cents = -l.amount_cents
    and bt2.source_account_id <> bt.source_account_id
    and e2.entry_date between e.entry_date - 9 and e.entry_date + 9
    -- A leg already matched nets with its own partner, never with this one (weekly autopay pairs).
    and not exists (select 1 from transfer_matches m2
      where m2.from_bank_transaction_id = bt2.id or m2.to_bank_transaction_id = bt2.id))`;

/**
 * Booked bank transactions in the window whose entry's other line is on `ledgerSql` and that no match holds yet, at
 * their books' amount (`bookedCentsSql`: an exported card row's stored amount has the opposite sign).
 */
async function booked(tx: Tx, companyId: string, w: Window, ledgerSql: ReturnType<typeof sql>, onlyFeed: boolean) {
  const res = await tx.execute<BookedRow>(sql`
    select distinct on (bt.id) bt.id as bt_id, bt.source_account_id as account_id,
      ${bookedCentsSql(sql.raw("bt"))}::text as cents,
      coalesce(e.description, bt.description) as description, e.entry_date::text as date, e.id as entry_id,
      lg.id as ledger_id, lg.name as ledger_name, bt.import_batch_id as batch_id, ${NETTED_SQL} as netted,
      bt.ext_bank_id as bank_ref, (select mt.related from mercury_transactions mt
        where mt.company_id = bt.company_id and mt.mercury_id = bt.ext_bank_id) as related
    from bank_transactions bt
    join journal_lines bl on bl.bank_transaction_id = bt.id
    join journal_entries e on e.id = bl.journal_entry_id
    join journal_lines l on l.journal_entry_id = e.id and l.bank_transaction_id is null
    join ledgers lg on lg.id = l.ledger_id
    where bt.company_id = ${companyId} and e.entry_date between ${w.from} and ${w.to} and ${ledgerSql} and ${UNMATCHED_BT}
      ${onlyFeed ? sql`and e.creation_source = 'transaction' and not exists (select 1 from journal_entries ce where ce.corrects_entry_id = e.id)` : sql``}
    order by bt.id`);
  return res.rows;
}

async function bookedNodes(tx: Tx, batch: BatchRecord, staged: TransferNode[], accounts: Map<string, Account>) {
  const dates = staged.map((n) => n.date).sort();
  if (dates.length === 0) return [];
  const w = { from: addDays(dates[0] ?? "", -9), to: addDays(dates.at(-1) ?? "", 9) };
  const { closeDate } = await loadCompany(tx, batch.companyId);
  const node = (r: BookedRow, type: "posted" | "existingCardPayable"): TransferNode => ({
    key: type === "posted" ? `bt:${r.bt_id}` : `entry:${r.entry_id}`,
    type,
    id: type === "posted" ? r.bt_id : r.entry_id,
    accountId: r.account_id,
    date: r.date,
    amountCents: BigInt(r.cents),
    description: r.description ?? "",
    bankTransactionId: r.bt_id,
    entryId: r.entry_id,
    ledger: { id: r.ledger_id, name: r.ledger_name },
    locked: isLocked(r.date, closeDate),
    history: type === "posted" && (r.batch_id === null || r.netted),
    historySource: type !== "posted" ? null : r.batch_id === null ? "export" : r.netted ? "netted" : null,
    bankRef: r.bank_ref,
    related: r.related ?? [],
  });
  const posted = (await booked(tx, batch.companyId, w, CLEARING_LEDGER_SQL, false)).map((r) => node(r, "posted"));
  const payable = await booked(tx, batch.companyId, w, CARD_PAYABLE_LEDGER_SQL, true);
  const existing = payable.filter((r) => !accounts.get(r.account_id)?.card).map((r) => node(r, "existingCardPayable"));
  await carryPostedChoices(tx, posted);
  return [...posted, ...existing];
}

const HINTS = ["PAYMENT", "TRANSFER", "THANK YOU"];

function scoreOf(s: TransferNode, t: TransferNode, days: number, accounts: Map<string, Account>): number {
  const text = `${s.description} ${t.description}`.toUpperCase();
  const last4s = [accounts.get(s.accountId)?.last4, accounts.get(t.accountId)?.last4].filter(Boolean) as string[];
  const hinted = HINTS.some((h) => text.includes(h)) || last4s.some((l) => text.includes(l));
  return Math.round((1 - days / 10 + (hinted ? 0.1 : 0)) * 100) / 100;
}

/** Mercury lists one side among the other's `relatedTransactions`. */
const linkedByMercury = (s: TransferNode, t: TransferNode): boolean =>
  (t.bankRef !== null && s.related.includes(t.bankRef)) || (s.bankRef !== null && t.related.includes(s.bankRef));

function edgeOf(s: TransferNode, t: TransferNode, accounts: Map<string, Account>): TransferEdge | null {
  if (s.accountId === t.accountId || s.amountCents === 0n || s.amountCents !== -t.amountCents) return null;
  const [sa, ta] = [accounts.get(s.accountId), accounts.get(t.accountId)];
  if (t.type === "existingCardPayable" && !(sa?.card && s.amountCents > 0n)) return null;
  const linked = linkedByMercury(s, t);
  const days = businessDaysBetween(s.date, t.date);
  if (days > 5 && !linked) return null;
  const kind = sa?.card || ta?.card ? "cardPayment" : "ownTransfer";
  const score = linked ? 1 : scoreOf(s, t, days, accounts);
  return { a: s, b: t, kind, score, fixed: s.fixed === t.key || t.fixed === s.key, linked };
}

/**
 * Every possible transfer pair in the company: each staged row against rows staged for other accounts, posted bank
 * transactions on a clearing ledger and (card payments) existing card-payable entries, with opposite equal amounts
 * 0–5 business days apart. Computed for the whole company, so both sides of a pair see the same result.
 */
export async function transferGraph(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<TransferGraph> {
  const accounts = await loadAccounts(tx, batch.companyId);
  const staged = await stagedNodes(tx, batch, rows);
  const others = await bookedNodes(tx, batch, staged, accounts);
  const nodes = new Map([...staged, ...others].map((n) => [n.key, n]));
  const edges: TransferEdge[] = [];
  for (const [i, s] of staged.entries()) {
    if (s.fixed === null) continue;
    for (const t of [...staged.slice(i + 1), ...others]) {
      if (t.fixed === null) continue;
      const edge = edgeOf(s, t, accounts);
      if (edge) edges.push(edge);
    }
  }
  const clearing = {
    cardPayment: await clearingLedger(tx, batch.companyId, "cardPayment"),
    ownTransfer: await clearingLedger(tx, batch.companyId, "ownTransfer"),
  };
  return { nodes, edges, accounts, clearing };
}

export interface Paired {
  edge: TransferEdge;
  other: TransferNode;
}

/** Best pairs first (the user's choices before any score); each node pairs once. */
export function pairUp(edges: readonly TransferEdge[]): Map<string, Paired> {
  const sorted = [...edges].sort(
    (x, y) =>
      Number(y.fixed) - Number(x.fixed) ||
      Number(y.linked) - Number(x.linked) ||
      y.score - x.score ||
      x.a.key.localeCompare(y.a.key) ||
      x.b.key.localeCompare(y.b.key),
  );
  const out = new Map<string, Paired>();
  for (const e of sorted) {
    if (out.has(e.a.key) || out.has(e.b.key)) continue;
    out.set(e.a.key, { edge: e, other: e.b });
    out.set(e.b.key, { edge: e, other: e.a });
  }
  return out;
}

function degrees(edges: readonly TransferEdge[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of edges) for (const k of [e.a.key, e.b.key]) out.set(k, (out.get(k) ?? 0) + 1);
  return out;
}

function noteFor(other: TransferNode, clearing: Ledger | null): string | null {
  if (!clearing) return "Add a Transfers Between Accounts ledger (19000) from the Chart of accounts to match transfers";
  if (other.historySource === "export") {
    return `Booked from your Mercury history on ${other.date}: confirm it if this is the same transfer`;
  }
  if (other.historySource === "netted") {
    return `Already booked against another account on ${other.date}: confirm it only if this is the same transfer`;
  }
  if (other.type !== "existingCardPayable") return null;
  const what = `${other.date} ${other.description}`;
  const from = other.ledger?.name ?? "the card liability";
  if (other.locked) {
    return `${what} is in a closed period: post a correction that moves it from ${from} to ${clearing.name}`;
  }
  return `Also move ${what} from ${from} to ${clearing.name}`;
}

/**
 * The stored proposal for `node` paired with `other`. It starts confirmed when the pair is the only candidate on both
 * sides and scores at least 0.7, when Mercury links the two sides, or when the user chose it; a pair needing a
 * clearing ledger the chart lacks never is.
 */
export function proposalFor(graph: TransferGraph, node: TransferNode, paired: Paired, degree: Map<string, number>) {
  const { edge, other } = paired;
  const clearing = other.type === "posted" ? other.ledger : graph.clearing[edge.kind];
  const action = other.type === "existingCardPayable" ? (other.locked ? "needsCorrection" : "repointToClearing") : null;
  // History from the Mercury export holds both legs of its own transfers, unmatched: one leg may look like the other
  // side of a new payment by coincidence, so it is only ever proposed; the user confirms it with one choice.
  const sole = degree.get(node.key) === 1 && degree.get(other.key) === 1 && edge.score >= 0.7 && !other.history;
  // Mercury's own link confirms the pair (never against export history: Phase B ruling I2).
  const linked = edge.linked && !other.history;
  const proposal: JsonProposal = {
    kind: edge.kind,
    counterpart: {
      type: other.type,
      id: other.id,
      accountName: graph.accounts.get(other.accountId)?.name ?? "",
      date: other.date,
      amountCents: other.amountCents.toString(),
      description: other.description,
      locked: other.locked,
    },
    score: edge.score,
    existingEntryAction: action,
    confirmed: clearing !== null && (edge.fixed || sole || linked),
    note: noteFor(other, clearing),
    correctionLink: action === "needsCorrection" ? `/cleanup-tasks?correct=${other.id}` : null,
  };
  const stored: StoredTransfer = {
    userSet: node.fixed === other.key,
    proposal,
    clearingLedgerId: clearing?.id ?? null,
    bankTransactionId: other.bankTransactionId,
    entryId: other.entryId,
  };
  return stored;
}

/** A confirmed proposal books the row to its clearing ledger, unless the user chose the row's category. */
function applyCategory(r: RowRecord): void {
  const stored = storedTransfer(r);
  if (stored?.proposal?.confirmed && !chosenByUser(r.categorySource)) {
    r.ledgerId = stored.clearingLedgerId;
    r.categorySource = "transfer";
    r.ruleId = null;
  } else if (r.categorySource === "transfer") {
    r.ledgerId = null;
    r.categorySource = null;
  }
}

/**
 * Proposes transfer pairs for the batch's rows (duplicates, held, skipped and excluded rows never pair) and books
 * confirmed ones to the clearing ledger. A proposal the user removed stays removed. An unmatched row that only looks
 * like a transfer is never booked to clearing here.
 */
export async function transferAnalysis(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void> {
  const graph = await transferGraph(tx, batch, rows);
  const pairs = pairUp(graph.edges);
  const degree = degrees(graph.edges);
  for (const r of rows) {
    const node = graph.nodes.get(`row:${r.id}`);
    const paired = node ? pairs.get(node.key) : undefined;
    const stored = storedTransfer(r);
    if (node && paired) r.transfer = proposalFor(graph, node, paired, degree);
    else r.transfer = stored?.userSet && !stored.proposal ? stored : null;
    applyCategory(r);
  }
}

/** The row's candidate pairs (for the user choosing one). */
export function candidatesOf(graph: TransferGraph, rowId: string): Paired[] {
  const key = `row:${rowId}`;
  return graph.edges.flatMap((e) =>
    e.a.key === key ? [{ edge: e, other: e.b }] : e.b.key === key ? [{ edge: e, other: e.a }] : [],
  );
}
