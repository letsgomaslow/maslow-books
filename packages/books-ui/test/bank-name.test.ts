import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BANK_CONNECTION_NAME } from "../src/format/bankName";

// The UI can't import core, so it keeps its own copy of the bank's name. Read core's file as text and hold the two
// equal, so a renamed connection can't leave one side saying the old name.
const coreSource = readFileSync(resolve(process.cwd(), "../books-core/src/mercury/name.ts"), "utf8");

describe("the bank connection's name", () => {
  it("is the same in the UI and in core", () => {
    const hit = /export const BANK_CONNECTION_NAME\s*=\s*"([^"]*)"/.exec(coreSource);
    expect(hit?.[1]).toBe(BANK_CONNECTION_NAME);
  });
});
