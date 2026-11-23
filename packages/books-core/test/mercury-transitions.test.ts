import { describe, expect, it } from "vitest";
import { type KnownTxn, snapshotOf, type TxnSnapshot, transition } from "../src/index.ts";

const base = {
  id: "m-1",
  accountId: "acct",
  amount: -12,
  status: "sent",
  postedAt: "2026-03-03T15:00:00Z",
  createdAt: "2026-03-03T14:00:00Z",
  kind: "externalTransfer",
  counterpartyName: "Blue Bottle",
  bankDescription: "BLUE BOTTLE 1234",
};

const snap = (more: Partial<typeof base> & { note?: string } = {}, sign: "asIs" | "flipped" = "asIs"): TxnSnapshot => {
  const s = snapshotOf({ ...base, ...more }, { fetchedFrom: "acct", bookTo: "acct", sign });
  if (!s) throw new Error("unreadable");
  return s;
};

const known = (state: KnownTxn["state"], from: TxnSnapshot, more: Partial<KnownTxn> = {}): KnownTxn => ({
  state,
  contentHash: from.contentHash,
  importRowId: state === "staged" ? "row-1" : null,
  booked: state === "posted" || state === "reviewNeeded" ? { amountCents: from.booksCents, date: "2026-03-03" } : null,
  settled: null,
  ...more,
});

describe("snapshotOf", () => {
  it("dates a posted transaction by the UTC date of postedAt", () => {
    expect(snap({ postedAt: "2026-03-03T23:30:00-05:00" }).postedDate).toBe("2026-03-04");
  });
  it("describes it by counterparty, else the bank's description", () => {
    expect(snap().description).toBe("Blue Bottle");
    expect(snap({ counterpartyName: "" }).description).toBe("BLUE BOTTLE 1234");
  });
  it("applies the account's confirmed sign to the books amount", () => {
    expect(snap({ amount: 30 }, "flipped")).toMatchObject({ amountCents: 3000n, booksCents: -3000n });
  });
  it("a note doesn't change the content hash; the amount does", () => {
    expect(snap({ note: "lunch" }).contentHash).toBe(snap().contentHash);
    expect(snap({ amount: -13 }).contentHash).not.toBe(snap().contentHash);
  });
  it("an unreadable amount gives no snapshot", () => {
    expect(snapshotOf({ ...base, amount: Number.NaN }, { fetchedFrom: "acct", bookTo: "acct", sign: "asIs" })).toBe(
      null,
    );
  });
});

describe("transition", () => {
  it("new pending waits", () => {
    expect(transition(null, snap({ status: "pending", postedAt: null as unknown as string }))).toEqual({
      kind: "record",
      state: "pending",
      unstageRowId: null,
    });
  });
  it("new sent with postedAt stages", () => {
    expect(transition(null, snap())).toEqual({ kind: "stage", unstageRowId: null });
  });
  it("sent without postedAt still waits", () => {
    expect(transition(null, snap({ postedAt: null as unknown as string }))).toMatchObject({ state: "pending" });
  });
  it.each(["cancelled", "failed", "blocked", "reversed"])("%s before posting is cancelled", (status) => {
    expect(transition(null, snap({ status }))).toEqual({ kind: "record", state: "cancelled", unstageRowId: null });
  });
  it("an unchanged hash does nothing", () => {
    expect(transition(known("posted", snap()), snap())).toEqual({ kind: "none" });
  });
  it("pending then sent stages", () => {
    const was = snap({ status: "pending", postedAt: null as unknown as string });
    expect(transition(known("pending", was), snap())).toEqual({ kind: "stage", unstageRowId: null });
  });
  it("a change while still staged restages (the staged copy is set aside)", () => {
    expect(transition(known("staged", snap()), snap({ amount: -15 }))).toEqual({
      kind: "stage",
      unstageRowId: "row-1",
    });
    expect(transition(known("staged", snap()), snap({ status: "cancelled" }))).toEqual({
      kind: "record",
      state: "cancelled",
      unstageRowId: "row-1",
    });
  });
  it("after posting, an amount change asks", () => {
    expect(transition(known("posted", snap()), snap({ amount: -15 }))).toEqual({
      kind: "changed",
      changes: [{ field: "amount", from: "-$12.00", to: "-$15.00" }],
    });
  });
  it("after posting, a date or status change asks", () => {
    expect(transition(known("posted", snap()), snap({ postedAt: "2026-03-05T15:00:00Z", status: "reversed" }))).toEqual(
      {
        kind: "changed",
        changes: [
          { field: "date", from: "2026-03-03", to: "2026-03-05" },
          { field: "status", from: "sent", to: "reversed" },
        ],
      },
    );
  });
  it("after posting, a description-only change is just recorded", () => {
    expect(transition(known("posted", snap()), snap({ counterpartyName: "Blue Bottle Coffee" }))).toEqual({
      kind: "refresh",
      state: "posted",
    });
  });
  it("a change Mercury takes back settles the review", () => {
    const changed = snap({ amount: -15 });
    const was = known("reviewNeeded", changed, {
      booked: { amountCents: -1200n, date: "2026-03-03" },
      settled: "posted",
    });
    expect(transition(was, snap())).toEqual({ kind: "refresh", state: "posted" });
  });
  it("a held or skipped row is only recorded", () => {
    expect(transition(known("held", snap()), snap({ amount: -15 }))).toEqual({ kind: "refresh", state: "held" });
    expect(transition(known("skipped", snap()), snap({ amount: -15 }))).toEqual({ kind: "refresh", state: "skipped" });
  });
});

describe("a duplicate of a transaction the export booked", () => {
  // The export dates entries by Mercury Books' own datetime, which needn't match the banking postedAt.
  const dup = (from: TxnSnapshot) => known("duplicate", from, { booked: { amountCents: from.booksCents, date: null } });
  it("compares amount and status, not the date", () => {
    expect(transition(dup(snap()), snap({ postedAt: "2026-03-05T15:00:00Z" }))).toEqual({
      kind: "refresh",
      state: "duplicate",
    });
    expect(transition(dup(snap()), snap({ amount: -15 }))).toMatchObject({ kind: "changed" });
  });
});
