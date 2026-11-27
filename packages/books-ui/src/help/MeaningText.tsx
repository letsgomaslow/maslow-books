import { useContractors } from "../api/hooks";
import { todayIso } from "../format/date";
import { formatCents } from "../format/money";
import { defaultTaxYear } from "../screens/taxes/TaxYearPicker";
import type { GlossaryEntry } from "./glossary";

/** Shown until core's threshold arrives (or if it can't): never a dollar figure typed here. */
const THRESHOLD_FALLBACK = "the IRS limit";

/** The year Help and the popovers talk about: the tax year the tax pages open on (spec §5.4). */
export const helpTaxYear = (): number => defaultTaxYear(todayIso(), 0);

/**
 * The 1099 threshold for `helpTaxYear()` as the contractors response gives it, e.g. `$2,000`. The contractors
 * response is the one place core reports `necThresholdCents(year)`, so Help reads it instead of typing the amount.
 */
export function useNecThreshold(): { threshold: string; year: number } {
  const year = helpTaxYear();
  const { data } = useContractors(year);
  // The year always goes with the threshold fetched for it, so a sentence reads well while that loads or fails.
  const threshold = data ? `$${formatCents(data.thresholdCents).replace(/\.00$/, "")}` : THRESHOLD_FALLBACK;
  return { threshold, year };
}

function ThresholdMeaning({ meaning }: { meaning: (ctx: { necThreshold: string; year: number }) => string }) {
  const { threshold, year } = useNecThreshold();
  return <>{meaning({ necThreshold: threshold, year })}</>;
}

/** A glossary entry's meaning; only an entry whose meaning needs the threshold loads it. */
export function MeaningText({ entry }: { entry: GlossaryEntry }) {
  const { meaning } = entry;
  return typeof meaning === "string" ? meaning : <ThresholdMeaning meaning={meaning} />;
}
