import { type ReactNode, useState } from "react";
import { useBusinessProfile } from "../../api/hooks";
import type { BusinessProfile } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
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
import { Section } from "./Section";

const NOT_SET = "Not set";

/** The owner's business details, read-only until "Edit details" (which the mirror does not offer). */
export function BusinessSection({ readOnly }: { readOnly: boolean }) {
  const profile = useBusinessProfile();
  const [editing, setEditing] = useState(false);
  let body: ReactNode;
  if (profile.error) body = <ErrorAlert message={`Could not load business details: ${profile.error.message}`} />;
  else if (!profile.data) body = <p className="mb-report__loading">Loading business details…</p>;
  else body = <BusinessFacts profile={profile.data} />;
  return (
    <Section title="Business details">
      {body}
      {readOnly || !profile.data ? null : (
        <div className="mb-settings__actions">
          <Button onClick={() => setEditing(true)}>Edit details</Button>
        </div>
      )}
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

function BusinessFacts({ profile: p }: { profile: BusinessProfile }) {
  const rows: [string, ReactNode][] = [
    ["Legal business name", p.legalName],
    ["Trade name (DBA)", p.tradeName],
    ["Legal structure", p.legalStructure && LEGAL_STRUCTURE_LABELS[p.legalStructure]],
    ["Tax classification", <TaxClassificationValue key="tax" profile={p} />],
    ["EIN", p.ein ? <MaskedEin key="ein" ein={p.ein} /> : null],
    ["State of formation", p.formationState && US_STATE_NAMES[p.formationState]],
    ["Date formed", p.dateFormed && formatDate(p.dateFormed, "long")],
    ["Registered to do business in", p.registeredStates.map((s) => US_STATE_NAMES[s]).join(", ") || null],
    ["Business activity code (NAICS)", p.naicsCode],
    ["Business address", address(p)],
    ["Fiscal year end", "Dec 31 (calendar year)"],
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
