import { useState } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { useCompany } from "../../api/provider";
import type { Company, IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { PageHeader } from "../../components/shell/PageHeader";
import { useHashTarget } from "../../components/useHashTarget";
import { formatDate, todayIso } from "../../format/date";
import { AiProvidersSection } from "./ai/AiProvidersSection";
import { BusinessSection } from "./BusinessSection";
import { MercurySection } from "./mercury/MercurySection";
import { Section } from "./Section";
import { TagsSection } from "./TagsSection";
import { TAXES_FILED_NOTE, TaxesFiledDialog } from "./TaxesFiledDialog";
import { YourDataSection } from "./YourDataSection";

type SettingsDialog = "taxes";

interface SectionInfo {
  id: string;
  title: string;
  /** Whether the section is on the page for this business (the contents list names only these). */
  shown: (company: Company | null) => boolean;
}

/** Your business and Taxes need the company; Connections, Tags and Your data are app-wide and always there. */
const needsCompany = (company: Company | null): boolean => company !== null;
const always = (): boolean => true;

const SECTIONS: SectionInfo[] = [
  { id: "your-business", title: "Your business", shown: needsCompany },
  { id: "connections", title: "Connections", shown: always },
  { id: "taxes", title: "Taxes", shown: needsCompany },
  { id: "tags", title: "Tags", shown: always },
  { id: "your-data", title: "Your data", shown: always },
];

/** The pointer to Tax money's new home is shown through this day. */
const TAX_MONEY_POINTER_UNTIL: IsoDate = "2027-01-31";

/** Scrolls to the section the URL's hash names, once the page has what it needs. */
function HashTarget({ id, ready }: { id: string; ready: boolean }) {
  useHashTarget(id, ready);
  return null;
}

/**
 * A contents list, then Your business (the owner's facts and Business details), Connections (Mercury for working
 * businesses, then the AI providers, which are app-wide), Taxes (the return filed), Tags and Your data (where the
 * books and receipts live). Month lock and tax money have their own pages (`/month-end/lock`, `/taxes/tax-money`). The
 * mirror only views its own books.
 */
export function SettingsScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const [dialog, setDialog] = useState<SettingsDialog | null>(null);
  const { hash } = useLocation();
  // Tax money used to be a section here: `/settings#tax-money` still lands on it.
  if (hash === "#tax-money") return <Navigate to="/taxes/tax-money" replace />;
  const now = today ?? todayIso();
  const visible = SECTIONS.filter((s) => s.shown(company));
  return (
    <div className="mb-settings">
      <PageHeader title="Settings" subtitle="Your business details, connections and data." />
      <Contents sections={visible} />
      {visible.map((s) => (
        <HashTarget key={s.id} id={s.id} ready />
      ))}
      {company ? <BusinessSection readOnly={readOnly} /> : <p className="mb-report__loading">Loading your business…</p>}
      <Section title="Connections" id="connections">
        {company && !readOnly && !company.isDemo ? <MercurySection /> : null}
        <AiProvidersSection today={now} />
      </Section>
      {company ? (
        <TaxesSection company={company} readOnly={readOnly} today={now} onChange={() => setDialog("taxes")} />
      ) : null}
      <TagsSection />
      <YourDataSection />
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

function Contents({ sections }: { sections: SectionInfo[] }) {
  return (
    <nav aria-label="On this page" className="mb-settings__contents">
      <ul>
        {sections.map((s) => (
          <li key={s.id}>
            <Link to={{ hash: `#${s.id}` }}>{s.title}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** "Return filed for 2025" when the date is a year end; any other date reads "Return filed through {date}". */
function returnFiled(date: IsoDate | null): { label: string; value: string } {
  if (!date) return { label: "Return filed for", value: "Not set" };
  if (date.endsWith("-12-31")) return { label: "Return filed for", value: date.slice(0, 4) };
  return { label: "Return filed through", value: formatDate(date, "long") };
}

interface TaxesSectionProps {
  company: Company;
  readOnly: boolean;
  today: IsoDate;
  onChange: () => void;
}

function TaxesSection({ company, readOnly, today, onChange }: TaxesSectionProps) {
  const filed = returnFiled(company.taxesFiledThrough);
  return (
    <Section title="Taxes" id="taxes">
      <dl className="mb-facts mb-settings__facts">
        <div className="mb-facts__row">
          <dt>{filed.label}</dt>
          <dd>
            <div className="mb-settings__value">
              <span>{filed.value}</span>
              {/* Only a locked period can be marked filed; the mirror never writes. */}
              {readOnly || !company.closeDate ? null : (
                <Button size="sm" aria-label="Change return filed for" onClick={onChange}>
                  Change
                </Button>
              )}
            </div>
            <p className="mb-settings__text">{TAXES_FILED_NOTE}</p>
          </dd>
        </div>
      </dl>
      {today <= TAX_MONEY_POINTER_UNTIL ? (
        <p className="mb-settings__text">
          <Link to="/taxes/tax-money">Tax money is now under Taxes &amp; CPA.</Link>
        </p>
      ) : null}
    </Section>
  );
}
