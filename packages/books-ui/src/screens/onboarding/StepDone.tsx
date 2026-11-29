import { useCallback, useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { useCompleteOnboarding } from "../../api/hooks";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { StepHeading } from "./parts";

/** Step 5: marks onboarding finished (once; a second call changes nothing), then goes Home by itself. */
export function StepDone() {
  const complete = useCompleteOnboarding();
  const navigate = useNavigate();
  const asked = useRef(false);
  const { mutate } = complete;
  const finish = useCallback(() => mutate(undefined, { onSuccess: () => navigate("/") }), [mutate, navigate]);
  useEffect(() => {
    // Once per visit, also under React's development double effects.
    if (asked.current) return;
    asked.current = true;
    finish();
  }, [finish]);
  return (
    <div className="mb-onboarding__form">
      <StepHeading title="You're set up" />
      {complete.error ? null : <p role="status">Finishing setup, then opening Home…</p>}
      <ErrorAlert message={complete.error ? `Could not finish setup: ${complete.error.message}` : null} />
      {complete.error ? (
        <div className="mb-form-actions mb-onboarding__foot">
          <Button variant="primary" size="lg" disabled={complete.isPending} onClick={finish}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
