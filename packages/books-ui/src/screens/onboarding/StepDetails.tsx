import { useState } from "react";
import { useBusinessProfile, useMercuryConnection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { BusinessProfileForm } from "../settings/BusinessProfileForm";
import { FillFromMercuryDialog } from "../settings/mercury/FillFromMercuryDialog";
import { BackButton, StepFooter, StepHeading, useGoToStep } from "./parts";

const NO_TOKEN_HINT =
  "Fill from Mercury appears once a Mercury token is saved (in the last step, or Settings → Mercury connection).";

/**
 * "Fill from Mercury" (Settings' own flow) for a working business whose Mercury token is saved; a hint otherwise.
 * Reading the connection asks this app, never Mercury.
 */
function FillFromMercury() {
  const { company, readOnly } = useCompany();
  const [open, setOpen] = useState(false);
  const eligible = !readOnly && company?.isDemo === false;
  const connection = useMercuryConnection(eligible);
  if (!eligible || !connection.data) return null;
  if (!connection.data.connected) return <p className="mb-field__hint">{NO_TOKEN_HINT}</p>;
  return (
    <>
      <Button onClick={() => setOpen(true)}>Fill from Mercury</Button>
      {open ? <FillFromMercuryDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Step 2: the business details form (all optional), with "Skip for now". */
export function StepDetails() {
  const profile = useBusinessProfile();
  const go = useGoToStep();
  const next = () => go("accounts");
  const actions = {
    submitLabel: "Save and continue",
    before: (
      <>
        <BackButton to="business" />
        <Button size="lg" onClick={next}>
          Skip for now
        </Button>
      </>
    ),
  };
  return (
    <div className="mb-onboarding__form">
      <StepHeading
        title="Business details"
        lead="Your accountant and the tax reports use these. Skip anything you don't have handy."
      />
      <div className="mb-onboarding__aside">
        <FillFromMercury />
      </div>
      {profile.error ? <ErrorAlert message={`Could not load business details: ${profile.error.message}`} /> : null}
      {profile.data ? (
        // The form reads the profile once: a fill from Mercury (a new profile) starts it again from the saved values.
        <BusinessProfileForm
          key={JSON.stringify(profile.data)}
          profile={profile.data}
          onDone={next}
          actions={actions}
        />
      ) : profile.error ? (
        <StepFooter back="business">
          <Button size="lg" onClick={next}>
            Skip for now
          </Button>
        </StepFooter>
      ) : (
        <p className="mb-report__loading">Loading business details…</p>
      )}
    </div>
  );
}
