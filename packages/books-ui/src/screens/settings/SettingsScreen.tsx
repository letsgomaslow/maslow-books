import { type ReactNode, useState } from "react";
import { useTags } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Company, IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate, todayIso } from "../../format/date";
import { AiProvidersSection } from "./ai/AiProvidersSection";
import { BusinessSection } from "./BusinessSection";
import { CloseDialog } from "./CloseDialog";
import { MercurySection } from "./mercury/MercurySection";
import { ReopenDialog } from "./ReopenDialog";
import { Section } from "./Section";
import { TAXES_FILED_NOTE, TaxesFiledDialog } from "./TaxesFiledDialog";
import { TaxMoneySection } from "./TaxMoneySection";

/** `/api/companies` does not expose filesystem paths, so the data folder is described, not shown. */
export const DATA_FOLDER_NOTE = "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)";

type SettingsDialog = "close" | "reopen" | "taxes";

/**
 * Business details (the owner's legal and tax facts), tax money (the tax professional's amounts and the tax account
 * Home compares them with), the Mercury connection (working businesses only), the AI
 * providers (app-wide, whichever business is selected), company facts (with the taxes-filed date), month close
 * (checklist, close, reopen) and the tag list. The mirror only views its own books.
 */
export function SettingsScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const [dialog, setDialog] = useState<SettingsDialog | null>(null);
  return (
    <div className="mb-settings">
      <PageHeader title="Settings" />
      {company ? <BusinessSection readOnly={readOnly} /> : null}
      {company ? <TaxMoneySection readOnly={readOnly} today={today ?? todayIso()} /> : null}
      {company && !readOnly && !company.isDemo ? <MercurySection /> : null}
      <AiProvidersSection today={today ?? todayIso()} />
      {company ? (
        <CompanySection company={company} readOnly={readOnly} onChangeTaxes={() => setDialog("taxes")} />
      ) : (
        <p className="mb-report__loading">Loading company…</p>
      )}
      {company ? <MonthCloseSection company={company} readOnly={readOnly} onOpen={setDialog} /> : null}
      <TagsSection />
      {dialog === "close" ? (
        <CloseDialog today={today ?? todayIso()} readOnly={readOnly} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "reopen" && company?.closeDate && !readOnly ? (
        <ReopenDialog
          closeDate={company.closeDate}
          taxesFiledThrough={company.taxesFiledThrough}
          onClose={() => setDialog(null)}
        />
      ) : null}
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

interface MonthCloseProps {
  company: Company;
  readOnly: boolean;
  onOpen: (dialog: SettingsDialog) => void;
}

function MonthCloseSection({ company, readOnly, onOpen }: MonthCloseProps) {
  return (
    <Section title="Month close">
      <p className="mb-settings__text">
        {company.closeDate
          ? `Entries dated on or before ${formatDate(company.closeDate, "long")} are locked; fix them with a correcting entry.`
          : "No period is closed yet."}
      </p>
      <div className="mb-settings__actions">
        {readOnly ? (
          <Button onClick={() => onOpen("close")}>View close checklist</Button>
        ) : (
          <>
            <Button variant="primary" onClick={() => onOpen("close")}>
              Close books through…
            </Button>
            {company.closeDate ? <Button onClick={() => onOpen("reopen")}>Reopen period</Button> : null}
          </>
        )}
      </div>
    </Section>
  );
}

function TagsSection() {
  const tags = useTags();
  const groups = tags.data?.groups ?? [];
  let body: ReactNode;
  if (tags.error) body = <ErrorAlert message={`Could not load tags: ${tags.error.message}`} />;
  else if (tags.isPending) body = <p className="mb-report__loading">Loading tags…</p>;
  else if (groups.length === 0) body = <p className="mb-muted">No tags yet.</p>;
  else
    body = groups.map((g) => (
      <div key={g.id} className="mb-settings__tag-group">
        <h3 className="mb-section-title">{g.name}</h3>
        {g.tags.length === 0 ? (
          <p className="mb-muted">No tags in this group.</p>
        ) : (
          <ul className="mb-settings__tags">
            {g.tags.map((t) => (
              <li key={t.id}>
                <span>{t.name}</span>
                {t.enabled ? null : <span className="mb-muted"> (disabled)</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    ));
  return (
    <Section title="Tags">
      <p className="mb-settings__text">Read-only: tags come from the Mercury import.</p>
      {body}
    </Section>
  );
}
