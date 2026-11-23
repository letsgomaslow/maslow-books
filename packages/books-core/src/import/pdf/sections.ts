// Statement section headings and the balance labels, as printed by banks and card issuers.

/** What a heading line does to the rows after it. */
export type SectionEffect = { sign: 1 | -1 } | { end: true };

const MONEY_IN =
  /^(deposits?|deposits (and|&) (other )?(additions|credits)|other deposits|additions|payments (and|&) (other )?credits|payments|credits|other credits)$/i;
const MONEY_OUT =
  /^(withdrawals?|other withdrawals|withdrawals (and|&) (other )?(debits|subtractions)|checks paid|debits|other debits|purchases|purchases (and|&) (other )?(adjustments|charges)|cash advances|charges)$/i;
const ENDS =
  /^(fees charged|interest charged|totals?( year-to-date)?|summary|account summary|interest charge calculation|total fees charged|total interest charged)$/i;

/**
 * A whole-line heading: "Deposits and Additions" or "Payments and Credits" (money in), "Withdrawals" or "Purchases
 * and Adjustments" (money out) set the sign of unsigned amounts below them; "Fees Charged", "Interest Charged",
 * "Totals" and "Summary" end the transaction region until the next money-in or money-out heading.
 */
export function sectionOf(lineText: string): SectionEffect | null {
  const text = lineText.trim().replace(/\s+/g, " ").replace(/:$/, "");
  if (MONEY_IN.test(text)) return { sign: 1 };
  if (MONEY_OUT.test(text)) return { sign: -1 };
  if (ENDS.test(text)) return { end: true };
  return null;
}

export const BEGINNING_LABEL = /\b(beginning|opening|previous) balance\b/i;
export const ENDING_LABEL = /\b(ending|closing|new) balance\b/i;
export const PERIOD_LABEL = /\b(statement period|opening\/closing date)\b/i;
