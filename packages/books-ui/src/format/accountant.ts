/** The owner's words for the person who does their taxes: their name once they've entered it, else "your accountant". */
export interface AccountantWords {
  /** Mid-sentence: "Priya" or "your accountant". */
  who: string;
  /** Mid-sentence possessive: "Priya's" or "your accountant's". */
  whose: string;
  /** At the start of a sentence. */
  Who: string;
  Whose: string;
}

const GENERIC = "your accountant";

/** Names are used as typed; every possessive takes 's (also after an s: "James's"). No name says "your accountant". */
export function accountantWords(name: string | null): AccountantWords {
  const trimmed = name?.trim() ?? "";
  if (trimmed === "") {
    return { who: GENERIC, whose: `${GENERIC}'s`, Who: "Your accountant", Whose: "Your accountant's" };
  }
  return { who: trimmed, whose: `${trimmed}'s`, Who: trimmed, Whose: `${trimmed}'s` };
}

/** Tax money's 1040-ES note (spec §10.2, ruling T19) with the accountant named; the core's own text stays generic. */
export const personalTaxNote = (w: AccountantWords): string =>
  "These Form 1040-ES dates are for your own estimated tax, not the business's. " +
  `Whether to pay them from the business is a question for ${w.who}.`;
