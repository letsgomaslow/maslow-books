import { type ReactNode, useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../components/Button";

/** The wizard's steps in order, as they appear in the URL (`/onboarding/:step`). */
export const STEPS = ["business", "details", "accounts", "data"] as const;
export type StepId = (typeof STEPS)[number] | "done";

/** The progress list's names. */
export const STEP_LABELS: Record<(typeof STEPS)[number], string> = {
  business: "Business",
  details: "Details",
  accounts: "Accounts",
  data: "Bring in data",
};

export const stepPath = (step: StepId): string => `/onboarding/${step}`;

/** Moves to another step (a new history entry, so the browser's Back goes back a step). */
export function useGoToStep(): (step: StepId) => void {
  const navigate = useNavigate();
  return (step) => navigate(stepPath(step));
}

/**
 * The step's single `h1`, focused when the step opens (so a screen reader starts at the new step) and named in the
 * document title. Steps are separate components, so each step change mounts a new heading.
 */
export function StepHeading({ title, lead }: { title: string; lead?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} · Set up · Maslow Books`;
    ref.current?.focus();
  }, [title]);
  return (
    <header className="mb-onboarding__head">
      <h1 ref={ref} className="mb-page-header__title" tabIndex={-1}>
        {title}
      </h1>
      {lead ? <p className="mb-onboarding__lead">{lead}</p> : null}
    </header>
  );
}

/** Back (to `back`), then whatever the step adds; the primary action comes last. */
export function StepFooter({ back, children }: { back?: StepId; children?: ReactNode }) {
  const go = useGoToStep();
  return (
    <div className="mb-form-actions mb-onboarding__foot">
      {back ? (
        <Button size="lg" onClick={() => go(back)}>
          Back
        </Button>
      ) : null}
      {children}
    </div>
  );
}

/** The Back button alone, for a footer another component draws (the business details form). */
export function BackButton({ to }: { to: StepId }) {
  const go = useGoToStep();
  return (
    <Button size="lg" onClick={() => go(to)}>
      Back
    </Button>
  );
}
