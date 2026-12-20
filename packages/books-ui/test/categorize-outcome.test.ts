import { describe, expect, it } from "vitest";
import { categorizeOutcomeText } from "../src/screens/home/needsYouText";

describe("categorizeOutcomeText (Categorize for you after a file is added, or from Questions)", () => {
  it("says how many were suggested, how, and that they wait for the owner's OK", () => {
    expect(categorizeOutcomeText({ status: "done", sameAsLast: 3, ai: 9, left: 2 })).toBe(
      "Suggested categories for 12 (3 the same as last time, 9 by AI). They wait for your OK in Questions. 2 still need a category.",
    );
    expect(categorizeOutcomeText({ status: "done", sameAsLast: 0, ai: 4, left: 0 })).toBe(
      "Suggested categories for 4 (4 by AI). They wait for your OK in Questions.",
    );
  });

  it("names Settings › AI when AI is off", () => {
    expect(categorizeOutcomeText({ status: "aiOff", sameAsLast: 2, left: 5 })).toBe(
      "Filled 2 the same as last time. 5 still need a category. AI suggestions are off (Settings › AI).",
    );
  });

  it("gives the AI's failure in plain words", () => {
    const text = categorizeOutcomeText({ status: "aiFailed", code: "PROVIDER_ERROR", sameAsLast: 0, left: 7 });
    expect(text).toMatch(/^AI couldn't suggest categories: .+\. 7 still need a category\.$/);
  });

  it("is null when there was nothing to do", () => {
    expect(categorizeOutcomeText({ status: "done", sameAsLast: 0, ai: 0, left: 0 })).toBeNull();
    expect(categorizeOutcomeText({ status: "aiOff", sameAsLast: 0, left: 0 })).toBeNull();
  });
});
