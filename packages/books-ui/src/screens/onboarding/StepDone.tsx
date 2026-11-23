import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { useCompleteOnboarding } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { StepHeading } from "./parts";

/** Step 5: marks onboarding finished (once; a second call changes nothing), then Home is one click away. */
export function StepDone() {
  const { company } = useCompany();
  const complete = useCompleteOnboarding();
  const navigate = useNavigate();
  const asked = useRef(false);
  const { mutate } = complete;
  useEffect(() => {
    // Once per visit, also under React's development double effects.
    if (asked.current) return;
    asked.current = true;
    mutate(undefined);
  }, [mutate]);
  const name = company?.name ?? "Your business";
  return (
    <div className="mb-onboarding__form">
      <StepHeading title="You're set up" />
      {complete.isPending ? <p role="status">Finishing setup…</p> : null}
      {complete.isSuccess ? (
        <p role="status">{`${name} is ready. Home shows what needs you first; the getting started list there tracks the rest.`}</p>
      ) : null}
      <ErrorAlert message={complete.error ? `Could not finish setup: ${complete.error.message}` : null} />
      <div className="mb-form-actions mb-onboarding__foot">
        {complete.error ? <Button onClick={() => mutate(undefined)}>Try again</Button> : null}
        <Button variant="primary" disabled={!complete.isSuccess} onClick={() => navigate("/")}>
          Go to Home
        </Button>
      </div>
    </div>
  );
}
