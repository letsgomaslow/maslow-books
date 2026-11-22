import { describe, expect, it } from "vitest";
import { localToday } from "../src/index.ts";

describe("localToday", () => {
  it("is the owner's wall-clock date, not the UTC one", () => {
    // Built from local fields: late evening here, which is already tomorrow in UTC west of Greenwich.
    expect(localToday(new Date(2026, 10, 21, 23, 30))).toBe("2026-11-21");
    expect(localToday(new Date(2026, 0, 1, 0, 5))).toBe("2026-01-01");
  });

  it("pads month and day", () => {
    expect(localToday(new Date(2025, 2, 4, 12))).toBe("2025-03-04");
  });

  it("defaults to the current clock", () => {
    const now = new Date();
    const want = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    expect(localToday()).toBe(want);
  });
});
