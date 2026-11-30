import { describe, expect, test } from "vitest";
import { accountantWords, personalTaxNote } from "../src/format/accountant";

describe("accountantWords", () => {
  test("a name is used as typed, with 's for whose", () => {
    expect(accountantWords("Priya")).toEqual({ who: "Priya", whose: "Priya's", Who: "Priya", Whose: "Priya's" });
  });

  test("no name (null, empty or only spaces) says your accountant", () => {
    const generic = {
      who: "your accountant",
      whose: "your accountant's",
      Who: "Your accountant",
      Whose: "Your accountant's",
    };
    expect(accountantWords(null)).toEqual(generic);
    expect(accountantWords("")).toEqual(generic);
    expect(accountantWords("   ")).toEqual(generic);
  });

  test("a name ending in s takes 's too", () => {
    expect(accountantWords("James").whose).toBe("James's");
    expect(accountantWords("Chris").whose).toBe("Chris's");
  });

  test("the personal tax note follows the name", () => {
    expect(personalTaxNote(accountantWords("Priya"))).toMatch(/question for Priya\.$/);
    expect(personalTaxNote(accountantWords(null))).toMatch(/question for your accountant\.$/);
  });
});
