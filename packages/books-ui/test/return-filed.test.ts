import { describe, expect, it } from "vitest";
import { returnFiled } from "../src/format/returnFiled";

describe("returnFiled", () => {
  it("reads Return filed for {year} when the date is a Dec 31", () => {
    expect(returnFiled("2025-12-31")).toEqual({ label: "Return filed for", value: "2025" });
  });
  it("reads Return filed through {date} for any other date", () => {
    expect(returnFiled("2026-03-31")).toEqual({ label: "Return filed through", value: "Mar 31, 2026" });
    expect(returnFiled("2025-12-30")).toEqual({ label: "Return filed through", value: "Dec 30, 2025" });
  });
  it("shows Not set for no date", () => {
    expect(returnFiled(null)).toEqual({ label: "Return filed for", value: "Not set" });
  });
});
