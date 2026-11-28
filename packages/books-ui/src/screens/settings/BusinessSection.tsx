import { type ReactNode, useState } from "react";
import { useBusinessProfile, useMercuryConnection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { BusinessProfile, Company } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { SidePanel } from "../../components/SidePanel";
import { formatDate } from "../../format/date";
import { BusinessProfileForm } from "./BusinessProfileForm";
import {
  LEGAL_STRUCTURE_LABELS,
  maskEin,
  TAX_CLASSIFICATION_LABELS,
  TAX_READY_NOTE,
  US_STATE_NAMES,
} from "./businessProfile";
import { FillFromMercuryDialog } from "./mercury/FillFromMercuryDialog";
import { RenameBusinessDialog } from "./RenameBusinessDialog";
import { Section } from "./Section";

const NOT_SET = "Not set";

/**
 * The owner's business details, read-only until "Edit details"; "Rename business" changes the name the switcher
 * shows (prefilled with the legal name). The mirror offers neither.
 */
export function BusinessSection({ readOnly }: { readOnly: boolean }) {
  const profile = useBusinessProfile();
  const { company } = useCompany();
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [filling, setFilling] = useState(false);
  const mercury = useMercuryConnection(!readOnly && company?.isDemo === false);
  let body: ReactNode;
  const load = loadState(profile);
  if (load.kind === "failed") body = <ErrorAlert message={`Could not load business details: ${load.error.message}`} />;
  else if (!profile.data) body = <p className="mb-report__loading">Loading business details…</p>;
  else body = <BusinessFacts profile={profile.data} company={company ?? undefined} />;
  return (
    <Section title="Your business" id="your-business">
      {body}
      {readOnly || !profile.data ? null : (
        <div className="mb-settings__actions">
          <Button onClick={() => setEditing(true)}>Edit details</Button>
          <Button onClick={() => setRenaming(true)}>Rename business</Button>
          {mercury.data?.connected ? <Button onClick={() => setFilling(true)}>Fill from Mercury</Button> : null}
        </div>
      )}
      {filling ? <FillFromMercuryDialog onClose={() => setFilling(false)} /> : null}
      {renaming && company ? (
        <RenameBusinessDialog
          initialName={profile.data?.legalName ?? company.name}
          onClose={() => setRenaming(false)}
        />
      ) : null}
      <SidePanel open={editing} onClose={() => setEditing(false)} title="Business details" width={560}>
        {profile.data ? <BusinessProfileForm profile={profile.data} onDone={() => setEditing(false)} /> : null}
      </SidePanel>
    </Section>
  );
}

function address(p: BusinessProfile): string | null {
  const region = [p.addressState, p.addressZip].filter(Boolean).join(" ");
  const parts = [p.addressStreet, p.addressCity, region].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

const lockedThrough = (company: Company | undefined): string =>
  company?.closeDate ? formatDate(company.closeDate, "long") : "Not locked yet";

function BusinessFacts({ profile: p, company }: { profile: BusinessProfile; company: Company | undefined }) {
  const rows: [string, ReactNode][] = [
    ["Legal business name", p.legalName],
    ["Trade name (DBA)", p.tradeName],
    ["Legal structure", p.legalStructure && LEGAL_STRUCTURE_LABELS[p.legalStructure]],
    ["Tax classification", <TaxClassificationValue key="tax" profile={p} />],
    ["EIN", p.ein ? <MaskedEin key="ein" ein={p.ein} /> : null],
    ["D-U-N-S Number", p.duns ?? "Not on file"],
    ["State of formation", p.formationState && US_STATE_NAMES[p.formationState]],
    ["Date formed", p.dateFormed && formatDate(p.dateFormed, "long")],
    ["Registered to do business in", p.registeredStates.map((s) => US_STATE_NAMES[s]).join(", ") || null],
    ["Business activity code (NAICS)", p.naicsCode],
    ["Business address", address(p)],
    ["Fiscal year end", "Dec 31 (calendar year)"],
    ["Books start", company ? formatDate(company.booksStartDate, "long") : null],
    ["Accounting basis", "Cash"],
    ["Books locked through", lockedThrough(company)],
  ];
  return (
    <dl className="mb-facts mb-settings__facts">
      {rows.map(([term, value]) => (
        <div key={term} className="mb-facts__row">
          <dt>{term}</dt>
          <dd>{value ?? NOT_SET}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The classification, with a nudge while it is unset or "Not sure": it decides the tax-ready reports. */
function TaxClassificationValue({ profile: p }: { profile: BusinessProfile }) {
  const unsure = p.taxClassification === null || p.taxClassification === "unknown";
  return (
    <>
      {p.taxClassification ? TAX_CLASSIFICATION_LABELS[p.taxClassification] : NOT_SET}
      {unsure ? <p className="mb-settings__text">{TAX_READY_NOTE}</p> : null}
    </>
  );
}

/** `••-•••1234` until "Show EIN"; the full number is not in the page while hidden. */
function MaskedEin({ ein }: { ein: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="mb-settings__value">
      <span className="mb-num">{shown ? ein : maskEin(ein)}</span>
      <Button size="sm" variant="ghost" aria-label={shown ? "Hide EIN" : "Show EIN"} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"}
      </Button>
    </span>
  );
}
