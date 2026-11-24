import { Link } from "react-router";
import { useBusinessProfile } from "../../api/hooks";
import type { TaxForm, TaxLine, TaxLineSection } from "../../api/types";
import { EmptyState } from "../../components/EmptyState";

export const SECTION_TITLES: Record<TaxLineSection, string> = {
  income: "Income",
  cogs: "Cost of goods sold",
  deductions: "Deductions",
  scheduleK: "Schedule K",
  scheduleM1: "Schedule M-1",
  notOnForm: "Not on the form",
};

/** `24b Deductible meals`; a line not on the form is its label alone. */
export const lineText = (line: Pick<TaxLine, "line" | "label">): string =>
  line.line === null ? line.label : `${line.line} ${line.label}`;

/** The return the business files, from Settings → Business details: null when it names none (or "unknown"). */
export function useTaxForm(): { form: TaxForm | null; pending: boolean; error: Error | null } {
  const profile = useBusinessProfile();
  const value = profile.data?.taxClassification ?? null;
  return {
    form: value === null || value === "unknown" ? null : value,
    pending: profile.isPending,
    error: profile.error,
  };
}

/** What a tax screen shows until the business profile says which return the business files. */
export function NoTaxClassification() {
  return (
    <EmptyState
      title="No tax classification"
      description="Choose which return the business files in Settings → Business details. Tax lines follow that form."
      action={
        <Link className="mb-button mb-button--secondary mb-button--sm" to="/settings">
          Open Settings → Business details
        </Link>
      }
    />
  );
}
