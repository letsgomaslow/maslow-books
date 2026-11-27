import { useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useCompany } from "../../api/provider";
import type { Company, IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate, todayIso } from "../../format/date";
import { AiProvidersSection } from "./ai/AiProvidersSection";
import { BusinessSection } from "./BusinessSection";
import { MercurySection } from "./mercury/MercurySection";
import { Section } from "./Section";
import { TagsSection } from "./TagsSection";
import { TAXES_FILED_NOTE, TaxesFiledDialog } from "./TaxesFiledDialog";

/** `/api/companies` does not expose filesystem paths, so the data folder is described, not shown. */
export const DATA_FOLDER_NOTE = "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)";

type SettingsDialog = "taxes";

/**
 * Business details (the owner's legal and tax facts), the Mercury connection (working businesses only), the AI
 * providers (app-wide, whichever business is selected), company facts (with the taxes-filed date) and the tag list.
 * Month close and tax money have their own pages (`/month-end/lock`, `/taxes/tax-money`). The mirror only views its
 * own books.
 */
export function SettingsScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const [dialog, setDialog] = useState<SettingsDialog | null>(null);
  const { hash } = useLocation();
  // Tax money used to be a section here: `/settings#tax-money` still lands on it.
  if (hash === "#tax-money") return <Navigate to="/taxes/tax-money" replace />;
  return (
    <div className="mb-settings">
      <PageHeader title="Settings" />
      {company ? <BusinessSection readOnly={readOnly} /> : null}
      {company && !readOnly && !company.isDemo ? <MercurySection /> : null}
      <AiProvidersSection today={today ?? todayIso()} />
      {company ? (
        <CompanySection company={company} readOnly={readOnly} onChangeTaxes={() => setDialog("taxes")} />
      ) : (
        <p className="mb-report__loading">Loading company…</p>
      )}
      <TagsSection />
      {dialog === "taxes" && company?.closeDate && !readOnly ? (
        <TaxesFiledDialog
          closeDate={company.closeDate}
          current={company.taxesFiledThrough}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

const closedThrough = (company: Company): string =>
  company.closeDate ? formatDate(company.closeDate, "long") : "Not closed yet";

interface CompanySectionProps {
  company: Company;
  readOnly: boolean;
  onChangeTaxes: () => void;
}

function CompanySection({ company, readOnly, onChangeTaxes }: CompanySectionProps) {
  const facts: [string, string][] = [
    ["Name", company.name],
    ["Books start", formatDate(company.booksStartDate, "long")],
    ["Accounting basis", "Cash"],
    ["Data folder", DATA_FOLDER_NOTE],
    ["Books closed through", closedThrough(company)],
  ];
  return (
    <Section title="Company">
      <dl className="mb-facts mb-settings__facts">
        {facts.map(([term, value]) => (
          <div key={term} className="mb-facts__row">
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <div className="mb-facts__row">
          <dt>Taxes filed through</dt>
          <dd>
            <div className="mb-settings__value">
              <span>{company.taxesFiledThrough ? formatDate(company.taxesFiledThrough, "long") : "Not set"}</span>
              {/* Only a closed period can be marked filed; the mirror never writes. */}
              {readOnly || !company.closeDate ? null : (
                <Button size="sm" aria-label="Change taxes filed through" onClick={onChangeTaxes}>
                  Change
                </Button>
              )}
            </div>
            <p className="mb-settings__text">{TAXES_FILED_NOTE}</p>
          </dd>
        </div>
      </dl>
    </Section>
  );
}
