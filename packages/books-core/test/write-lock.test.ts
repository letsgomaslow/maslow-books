// Every transaction in the books takes its business's lock before it reads or writes anything
// (docs/superpowers/plans/2026-12-03-hosted-h2a-write-lock-audit.md). This reads the source as text, so a new one that
// doesn't fails here.
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Take the lock themselves: `file#function`, the file under `src`. */
const LOADERS = [
  "ledger/company-state.ts#lockCompany",
  "ledger/company-state.ts#loadWritableCompany",
  "mercury/errors.ts#loadMercuryCompany",
];

/** Start with a loader, or with another of these. */
const LOCKING_HELPERS = [
  "cleanup/detectors.ts#detectInTransaction",
  "import/ai/statement.ts#stagedPdf",
  "import/held.ts#loadHeldRow",
  "import/mercury-export/load.ts#companyCloseDate",
  "import/post.ts#assertCanPost",
  "import/stage.ts#createBatch",
  "ledger/edit.ts#applyCategorization",
  "ledger/edit.ts#bankAndOtherLines",
  "ledger/edit.ts#loadManualEntry",
  "mercury/invoices-sync.ts#applyInvoicing",
  "receipts/receipts.ts#stillOurs",
  "reconcile/reconcile.ts#begin",
];

/** Functions whose transaction doesn't start with the lock, and why that is safe. No audit row marked OK belongs here. */
const EXEMPT: Record<string, string> = {
  "cleanup/card-payments.ts#previewCardPaid": "read-only",
  "cleanup/detectors.ts#retireKinds": "a savepoint in `detectInTransaction`, which holds the lock",
  "close/checklist.ts#detectUnlessBusy": "a read's detection: it skips a locked business instead of waiting",
  "demo/reset.ts#resetDemo": "its own `FOR UPDATE` on the business: the delete needs the stronger lock",
  "invoices/preview.ts#previewInvoiceMatch": "read-only",
  "ledger/company.ts#createCompany": "nobody sees the business until it commits",
  "ledger/upsert.ts#applyLedgerUpserts": "a savepoint: its callers hold the lock",
  "mercury/card-sign.ts#store": "H4: re-check the mapping under the lock before hosted Mercury sync opens",
  "mercury/invoices-sync.ts#syncMercuryInvoices": "append-only: one audit row",
  "mercury/sign-gate.ts#markVerified": "H4: re-check the mapping under the lock before hosted Mercury sync opens",
  "mercury/sync.ts#recordCategorize": "one owner per row: the run's own counts",
  "receipts/receipts.ts#auditFailedRead": "append-only: one audit row",
  "receipts/receipts.ts#insertReceipt": "the unique (business, file) key settles a double upload",
  "receipts/receipts.ts#recoverInterruptedReceipts":
    "locks when given a business; its global form runs at the local app's start-up, before anyone else writes",
  "settings/app-settings.ts#markOwnerPicksBackfilled": "app-wide; only the local app's startup runs it",
  "settings/app-settings.ts#removeProviderKey": "app-wide: the key's own row",
  "settings/app-settings.ts#setProviderKey": "app-wide: the key's own row",
  "settings/app-settings.ts#updateAiSettings": "app-wide: it locks the settings' own row",
  "tax/package.ts#buildCpaPackage": "append-only: one audit row",
  "tax/payees.ts#revealTin": "append-only: one audit row, and it must work on the mirror",
};

/** Functions that write with `db` itself, outside a transaction and so without the lock, and why that is safe. */
const BARE_WRITES: Record<string, string> = {
  "ai/run.ts#recordRun": "append-only: one row per run",
  "cli.ts#findMercuryCompany":
    "the local command line, alone with the database: it gives an old business its role once",
  "files/store.ts#createFileStore": "the unique (business, sha256) key settles a double upload",
  "members/creators.ts#approveCreator": "app-wide, no business: one statement, and the address is the key",
  "mercury/sync.ts#run": "append-only: the run's own row",
};

const SRC = fileURLToPath(new URL("../src", import.meta.url));
type Sources = Map<string, string>;

/** Comments blanked out (their words aren't uses), read left to right so that one inside another, or a string, is left. */
const withoutComments = (code: string): string =>
  code.replace(/"(?:\\.|[^"\\\n])*"|\/\/.*|\/\*[\s\S]*?\*\//g, (part) =>
    part.startsWith('"') ? part : part.replace(/[^\n]/g, " "),
  );

const readSources = (): Sources =>
  new Map(
    readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => [f.split("\\").join("/"), withoutComments(readFileSync(`${SRC}/${f}`, "utf8"))]),
  );

const DECLARATION = /^(?:export )?(?:async )?(?:function (\w+)|const (\w+) =)/gm;

/** The top-level function or constant `index` is in. */
function enclosing(code: string, index: number): string {
  const before = [...code.slice(0, index).matchAll(DECLARATION)].at(-1);
  return before?.[1] ?? before?.[2] ?? "(top level)";
}

/** `name` as `file#function`: declared in `file`, or imported into it. */
function resolve(file: string, code: string, name: string): string {
  for (const [, names = "", from = ""] of code.matchAll(/^import (?:type )?\{([^}]*)\} from "(\.[^"]*)"/gm)) {
    if (new RegExp(`\\b${name}\\b`).test(names)) return `${posix.join(posix.dirname(file), from)}#${name}`;
  }
  return `${file}#${name}`;
}

/** Code that ends right before a call that only runs sometimes: after `if (…)`, `else`, `&&`, `||` or `?`. */
const CONDITIONAL =
  /(?:\bif\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\{?|\belse\s*\{?|&&|\|\||\?)\s*(?:(?:const|let)\s[^=;]*=\s*)?(?:return\s+)?\(?(?:await\s+)?$/;

/**
 * What the code from `start` does first with `tx`: the function it passes it to, or null for a query of its own, or for
 * a call that only runs sometimes.
 */
function firstUse(file: string, code: string, start: number, tx: string): string | null {
  const use = new RegExp(`\\b${tx}\\b`, "g");
  use.lastIndex = start;
  for (let hit = use.exec(code); hit; hit = use.exec(code)) {
    // `set local …` reads and locks nothing, so it may come first.
    if (/^\.execute\(\s*sql`\s*set local /.test(code.slice(hit.index + tx.length))) continue;
    const call = /(?<![.\w])(\w+)\(\s*$/.exec(code.slice(start, hit.index));
    if (!call?.[1] || CONDITIONAL.test(code.slice(start, start + call.index))) return null;
    return resolve(file, code, call[1]);
  }
  return null;
}

/** Whether a function given the transaction starts with a loader or a listed helper. */
const locks = (callee: string | null): boolean =>
  callee !== null && (LOADERS.includes(callee) || LOCKING_HELPERS.includes(callee));

/** The functions with a transaction that doesn't take the lock first, as `file#function`. */
function unlocked(sources: Sources): string[] {
  const out = new Set<string>();
  for (const [file, code] of sources) {
    for (const call of code.matchAll(/\.transaction\(/g)) {
      const start = call.index + call[0].length;
      const callback = /^\s*(?:async )?\(?(\w+)(?:: Tx)?\)?\s*=>/.exec(code.slice(start));
      const tx = callback?.[1];
      // A callback that isn't written in place can't be checked, so it counts as unlocked.
      if (!callback || !tx || !locks(firstUse(file, code, start + callback[0].length, tx)))
        out.add(`${file}#${enclosing(code, call.index)}`);
    }
  }
  return [...out].sort();
}

/** The functions that insert, update or delete with `db` itself (`ctx.db` too), as `file#function`. */
function bareWrites(sources: Sources): string[] {
  const out = new Set<string>();
  for (const [file, code] of sources) {
    for (const write of code.matchAll(/\bdb\s*\.(?:insert|update|delete)\(/g))
      out.add(`${file}#${enclosing(code, write.index)}`);
  }
  return [...out].sort();
}

/** The listed helpers that are gone, or that don't start with the lock themselves. */
function brokenHelpers(sources: Sources, helpers: readonly string[]): string[] {
  return helpers.filter((id) => {
    const [file = "", name = ""] = id.split("#");
    const code = sources.get(file) ?? "";
    const declared = new RegExp(`^(?:export )?async function ${name}\\(\\s*(\\w+): Tx\\b`, "m").exec(code);
    if (!declared?.[1]) return true;
    return !locks(firstUse(file, code, declared.index + declared[0].length, declared[1]));
  });
}

describe("every transaction takes the business's lock first", () => {
  const sources = readSources();

  it("finds the transactions", () => {
    expect([...sources.values()].join("").match(/\.transaction\(/g)?.length).toBeGreaterThan(90);
  });

  it("except the listed ones, all of which still need to be listed", () => {
    expect(unlocked(sources)).toEqual(Object.keys(EXEMPT).sort());
  });

  it("nothing else writes outside a transaction, and all of those still need to be listed", () => {
    expect(bareWrites(sources)).toEqual(Object.keys(BARE_WRITES).sort());
  });

  it("the listed helpers and loaders exist, and the helpers start with the lock", () => {
    expect(brokenHelpers(sources, LOCKING_HELPERS)).toEqual([]);
    for (const id of LOADERS) {
      const [file = "", name] = id.split("#");
      expect(sources.get(file), id).toContain(`export async function ${name}(tx: Tx,`);
    }
  });
});

describe("the scanner", () => {
  const FILE = "import/held.ts";
  const sample = (body: string): Sources =>
    new Map([
      [
        FILE,
        withoutComments(`import { loadWritableCompany } from "../ledger/company-state.ts";
${body}`),
      ],
    ]);
  const helper = (first: string) => `async function loadHeldRow(tx: Tx, companyId: string) {
  ${first}
  return tx.select().from(importRows);
}
export async function dismiss(db: BooksDb, companyId: string) {
  await db.transaction(async (tx) => {
    const row = await loadHeldRow(tx, companyId);
  });
}`;

  it("passes a transaction that locks first, after a `set local` too", () => {
    const code = `export async function save(db: BooksDb, companyId: string) {
  await db.transaction(async (tx) => {
    // tx waits here
    await tx.execute(sql\`set local lock_timeout = '60s'\`);
    const { closeDate } = await loadWritableCompany(tx, companyId);
    await tx.select().from(companies);
  });
}`;
    expect(unlocked(sample(code))).toEqual([]);
  });

  it("finds one that reads first", () => {
    const code = `export async function save(db: BooksDb, companyId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(ledgers);
    await loadWritableCompany(tx, companyId);
  });
}`;
    expect(unlocked(sample(code))).toEqual([`${FILE}#save`]);
  });

  const saving = (body: string) =>
    sample(`export async function save(db: BooksDb, companyId: string, only?: Only) {
  await db.transaction(async (tx) => {
    ${body}
    await tx.update(receipts).set({ status: "needsReview" });
  });
}`);

  it.each([
    "if (only) await loadWritableCompany(tx, companyId);",
    "if (known(only) && (await ready(only.id))) {\n      await loadWritableCompany(tx, companyId);\n    }",
    "if (!only) skip();\n    else await loadWritableCompany(tx, companyId);",
    "const company = only ? await loadWritableCompany(tx, companyId) : null;",
    "only && (await loadWritableCompany(tx, companyId));",
  ])("finds one that only locks sometimes: %s", (lock) => {
    expect(unlocked(saving(lock))).toEqual([`${FILE}#save`]);
  });

  it.each([
    "if (!only) return;\n    await loadWritableCompany(tx, companyId);",
    "if (!(await loadWritableCompany(tx, companyId))) return;",
  ])("passes a lock that always runs before the first write: %s", (lock) => {
    expect(unlocked(saving(lock))).toEqual([]);
  });

  it("finds a write with the database itself, over several lines or through a context", () => {
    const code = sample(`export async function save(db: BooksDb) {
  const [row] = await db
    .insert(tags)
    .values({});
}
const drop = async (ctx: Ctx) => ctx.db.delete(tags);
async function rename(tx: Tx) {
  await tx.update(tags).set({});
}`);
    expect(bareWrites(code)).toEqual([`${FILE}#drop`, `${FILE}#save`]);
  });

  it("passes one that locks through a listed helper", () => {
    const code = sample(helper("await loadWritableCompany(tx, companyId);"));
    expect(unlocked(code)).toEqual([]);
    expect(brokenHelpers(code, [`${FILE}#loadHeldRow`])).toEqual([]);
  });

  it("finds a helper that reads first, and one that is gone", () => {
    const code = sample(helper("await loadBatch(tx, companyId);\n  await loadWritableCompany(tx, companyId);"));
    expect(brokenHelpers(code, [`${FILE}#loadHeldRow`, `${FILE}#gone`])).toEqual([
      `${FILE}#loadHeldRow`,
      `${FILE}#gone`,
    ]);
  });
});
