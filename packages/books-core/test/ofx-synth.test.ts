import { describe, expect, it } from "vitest";
import * as words from "../src/import/ofx/messages.ts";
import { type OfxBlock, readOfx } from "../src/import/ofx/read.ts";
import { generateActivity, type SynthLedger, type SynthStatement } from "../src/synth/ledger.ts";
import { renderOfx } from "../src/synth/ofx.ts";
import { canonical } from "./pdf-helpers.ts";

const big = (_: string, v: unknown): unknown => (typeof v === "bigint" ? v.toString() : v);
const same = (a: unknown, b: unknown): void => expect(JSON.stringify(a, big)).toBe(JSON.stringify(b, big));

const activity = (seed: number): SynthLedger =>
  generateActivity({
    seed,
    start: "2026-01-01",
    months: 2,
    accounts: [
      { key: "checking", kind: "checking", openingCents: 2_413_350n },
      { key: "card", kind: "creditCard", openingCents: 98_812n },
    ],
  });

function statements(ledger: SynthLedger, key: string): SynthStatement[] {
  const found = ledger.accounts.find((a) => a.key === key)?.statements;
  if (!found) throw new Error(`no ${key}`);
  return found;
}

function blocksOf(bytes: Uint8Array): OfxBlock[] {
  const file = readOfx(bytes);
  if (file.kind !== "ok") throw new Error(`expected ok, got ${file.kind}: ${file.reason}`);
  return file.blocks;
}

function only(bytes: Uint8Array): OfxBlock {
  const blocks = blocksOf(bytes);
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  if (!block) throw new Error("no block");
  return block;
}

/** Each row's FITID (the bank ref without its `ofx:` prefix), keyed by date, amount and occurrence. */
function idsByTransaction(block: OfxBlock): Map<string, string> {
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const r of block.rows) {
    const base = `${r.date}|${r.amountCents}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.set(`${base}|${n}`, r.bankRef ?? "");
  }
  return out;
}

describe("renderOfx: round trip through readOfx", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const version of ["1", "2"] as const) {
      for (const key of ["checking", "card"]) {
        it(`seed ${seed}, version ${version}, ${key}: rows, ending and period equal the truth`, () => {
          const [jan] = statements(activity(seed), key);
          if (!jan) throw new Error("no January");
          const block = only(renderOfx(jan, { version }));
          expect(block.kind).toBe(jan.kind);
          same(canonical(block.rows), canonical(jan.rows));
          expect(block.balances.endingCents).toBe(jan.endingCents);
          expect(block.balances.beginningCents).toBeNull();
          expect(block.balances.periodStart).toBe(jan.periodStart);
          expect(block.balances.periodEnd).toBe(jan.periodEnd);
          expect(block.acctId).toBe("000012345678");
          expect(block.startsMidDay).toBe(false);
          expect(block.warnings).toEqual([]);
          expect(block.rows.every((r) => r.bankRef?.startsWith("ofx:"))).toBe(true);
        });
      }
    }
  }
});

describe("renderOfx: options", () => {
  const ledger = activity(7);
  const [jan, feb] = statements(ledger, "checking");
  const [cardJan] = statements(ledger, "card");
  if (!jan || !feb || !cardJan) throw new Error("missing statements");

  it("writes the card balance negative, and reads back the amount owed with no warning", () => {
    const text = new TextDecoder().decode(renderOfx(cardJan, { version: "1" }));
    expect(text).toContain(`<BALAMT>-`);
    expect(only(renderOfx(cardJan, { version: "1" })).balances.endingCents).toBe(cardJan.endingCents);
  });

  it("raises the reuse warning for repeated ids, and leaves every row without an id", () => {
    for (const version of ["1", "2"] as const) {
      const block = only(renderOfx(jan, { version, fitidStyle: "repeated" }));
      expect(block.warnings).toContain(words.REUSED_IDS);
      expect(block.rows.every((r) => r.bankRef === null)).toBe(true);
    }
  });

  it("numbers rows from 1 in each file for perFileSequence", () => {
    const refs = only(renderOfx(feb, { version: "1", fitidStyle: "perFileSequence" })).rows.map((r) => r.bankRef);
    expect(new Set(refs)).toEqual(new Set(feb.rows.map((_, i) => `ofx:${i + 1}`)));
  });

  it("still reads with a BOM and CRLF line ends", () => {
    for (const version of ["1", "2"] as const) {
      const bytes = renderOfx(jan, { version, bom: true, crlf: true });
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(new TextDecoder().decode(bytes)).toContain("\r\n");
      const block = only(bytes);
      same(canonical(block.rows), canonical(jan.rows));
      expect(block.balances.endingCents).toBe(jan.endingCents);
    }
  });

  it("gives the balance a later date when asked, so the ending is left to the owner", () => {
    const block = only(renderOfx(jan, { version: "1", ledgerBalAsOf: "later" }));
    expect(block.balances.endingCents).toBeNull();
    expect(block.warnings.some((w) => w.includes("after this statement ends"))).toBe(true);
  });

  it("writes the account and routing ids it is given", () => {
    const text = new TextDecoder().decode(renderOfx(jan, { version: "2", acctId: "000087654321" }));
    expect(text).toContain("<BANKID>999999999</BANKID>");
    expect(only(renderOfx(jan, { version: "2", acctId: "000087654321" })).last4).toBe("4321");
  });

  it("writes several statements as one block each, in order, with per-statement options", () => {
    const bytes = renderOfx(
      [jan, cardJan],
      [
        { version: "1", acctId: "000011112222" },
        { version: "1", acctId: "000033334444" },
      ],
    );
    const blocks = blocksOf(bytes);
    expect(blocks.map((b) => [b.kind, b.last4])).toEqual([
      ["bank", "2222"],
      ["card", "4444"],
    ]);
    same(canonical(blocks[1]?.rows ?? []), canonical(cardJan.rows));
  });

  it("escapes characters that would break the markup, and keeps accents", () => {
    const odd: SynthStatement = {
      ...jan,
      rows: [{ date: jan.periodStart, description: "Fish & Chips <Café>", amountCents: -1_250n }],
      endingCents: jan.beginningCents - 1_250n,
    };
    for (const version of ["1", "2"] as const) {
      expect(only(renderOfx(odd, { version })).rows[0]?.description).toBe("Fish & Chips <Café>");
    }
  });
});

describe("renderOfx: stable ids belong to the transaction, not the file", () => {
  it("gives overlapping rows the same FITIDs in two downloads, even under other names", () => {
    const [jan, feb] = statements(activity(11), "checking");
    if (!jan || !feb) throw new Error("missing statements");
    const overlapStart = "2026-01-27";
    const rows = [...jan.rows.filter((r) => r.date >= overlapStart), ...feb.rows];
    const overlapping: SynthStatement = {
      kind: "bank",
      periodStart: overlapStart,
      periodEnd: feb.periodEnd,
      beginningCents: 0n,
      endingCents: rows.reduce((a, r) => a + r.amountCents, 0n),
      rows,
    };
    const first = idsByTransaction(only(renderOfx(jan, { version: "1", fitidStyle: "stable" })));
    const second = idsByTransaction(
      only(renderOfx(overlapping, { version: "2", fitidStyle: "stable", describe: (d) => `POS ${d.toUpperCase()}` })),
    );
    const shared = [...first.keys()].filter((k) => k >= overlapStart);
    expect(shared.length).toBeGreaterThan(0);
    for (const k of shared) expect(second.get(k)).toBe(first.get(k));
    expect(new Set(first.values()).size).toBe(first.size);
  });

  it("gives two identical same-day rows different ids", () => {
    const [jan] = statements(activity(3), "checking");
    if (!jan) throw new Error("no January");
    const block = only(renderOfx(jan, { version: "1" }));
    const coffees = block.rows.filter((r) => r.amountCents === -450n);
    expect(coffees.length).toBeGreaterThanOrEqual(2);
    expect(new Set(coffees.map((r) => r.bankRef)).size).toBe(coffees.length);
  });
});
