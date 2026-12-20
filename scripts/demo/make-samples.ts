// Makes sample bank files (made-up bank) that continue the demo business into December, and proves each one reads
// and ties out by staging it on an in-memory copy of the demo. No real data, no network.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const SRC = new URL("../../packages/books-core/src", import.meta.url).pathname;
const core = await import(`${SRC}/index.ts`);
const { openDatabase } = await import(`${SRC}/db/client.ts`);
const { listSourceAccounts } = await import(`${SRC}/accounts/source-accounts.ts`);
const { generateStatement } = await import(`${SRC}/synth/ledger.ts`);
const { createRng } = await import(`${SRC}/synth/rng.ts`);
const { renderOfx } = await import(`${SRC}/synth/ofx.ts`);

const OUT = process.argv[2];
const TODAY = "2026-12-19";
const db = await openDatabase({ log: () => {} });
const store = core.createFileStore(await mkdtemp(join(tmpdir(), "samples-files-")), db);
const { companyId } = await core.createDemoBusiness(db, store, { today: TODAY }, "samples");
const accounts = await listSourceAccounts(db, companyId);

async function stage(accountId: string, kind: "bank" | "card", bytes: Uint8Array, name: string) {
  const input = { sourceAccountId: accountId, statementKind: kind, fileName: name, mediaType: "application/x-ofx", bytes };
  const { batchId } = await core.stageStatement(db, store, companyId, input, core.ofxExtractor(db, companyId, accountId), "samples");
  return { batchId, review: await core.getBatchReview(db, companyId, batchId) };
}

const specs = [
  { last4: "1111", kind: "bank" as const, file: "sample-bank-checking-dec-2026", rows: 16, seed: 1201 },
  { last4: "2222", kind: "card" as const, file: "sample-bank-card-dec-2026", rows: 12, seed: 1202 },
];
for (const s of specs) {
  const acct = accounts.find((a: { last4?: string | null }) => a.last4 === s.last4);
  if (!acct) throw new Error(`no demo account ••${s.last4}`);
  const draft = generateStatement(createRng(s.seed), { kind: s.kind, periodStart: "2026-12-01", periodEnd: "2026-12-18", beginningCents: 0n, rowCount: s.rows });
  const opts = { acctId: `00004417${s.last4}`, fitidStyle: "stable" as const };
  // First pass learns the books' balance on Nov 30 (the reader takes the beginning from the books, ruling R5).
  const probe = await stage(acct.id, s.kind, renderOfx(draft, { version: "1", ...opts }), "probe.qbo");
  const beginning = probe.review.balances.beginningCents as bigint;
  await core.discardBatch(db, companyId, probe.batchId, "samples");
  const stmt = generateStatement(createRng(s.seed), { kind: s.kind, periodStart: "2026-12-01", periodEnd: "2026-12-18", beginningCents: beginning, rowCount: s.rows });
  const files: [string, Uint8Array][] = [
    [`${s.file}.qbo`, renderOfx(stmt, { version: "1", crlf: true, ...opts })],
    [`${s.file}.qfx`, renderOfx(stmt, { version: "1", ...opts })],
    [`${s.file}.ofx`, renderOfx(stmt, { version: "2", ...opts })],
  ];
  for (const [name, bytes] of files) {
    const r = await stage(acct.id, s.kind, bytes, name);
    console.log(`${name}: format=${r.review.batch.format} rows=${stmt.rows.length} beginning=${beginning} ending=${stmt.endingCents} tieOut=${r.review.tieOut.status}`);
    await core.discardBatch(db, companyId, r.batchId, "samples");
    await writeFile(join(OUT, name), bytes);
  }
}
process.exit(0);
