import { tieOut } from "../src/import/gate.ts";
import type { ExtractResult, StatementKind } from "../src/import/types.ts";
import type { SynthRow, SynthStatement } from "../src/synth/ledger.ts";

type Comparable = Pick<SynthRow, "date" | "description" | "amountCents">;

/** Rows as `{ date, description, amountCents }`, sorted (a card statement prints by section, not by date). */
export function canonical(rows: readonly Comparable[]): Comparable[] {
  return rows
    .map((r) => ({ date: r.date, description: r.description, amountCents: r.amountCents }))
    .sort((a, b) =>
      a.date !== b.date
        ? a.date.localeCompare(b.date)
        : a.amountCents !== b.amountCents
          ? a.amountCents < b.amountCents
            ? -1
            : 1
          : a.description.localeCompare(b.description),
    );
}

export interface Verdict {
  status: "tiesOut" | "difference" | "needsBalances" | "notVerifiable" | Exclude<ExtractResult["kind"], "rows">;
  matches: boolean;
}

/** The extract's tie-out status (or its failure kind), and whether its rows equal the truth. */
export function verdict(result: ExtractResult, truth: SynthStatement, kind: StatementKind): Verdict {
  if (result.kind !== "rows") return { status: result.kind, matches: false };
  const status = tieOut(result.rows, result.balances, kind).status;
  const matches = JSON.stringify(canonical(result.rows), big) === JSON.stringify(canonical(truth.rows), big);
  return { status, matches };
}

const big = (_: string, v: unknown): unknown => (typeof v === "bigint" ? v.toString() : v);
