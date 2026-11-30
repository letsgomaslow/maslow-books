import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router";
import { useSourceAccounts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { MaslowLogo } from "../../components/MaslowLogo";
import { STEP_LABELS, STEPS, type StepId, stepPath } from "./parts";
import { StepAccounts } from "./StepAccounts";
import { StepBringData } from "./StepBringData";
import { StepBusiness, setupTarget } from "./StepBusiness";
import { StepDetails } from "./StepDetails";
import { StepDone } from "./StepDone";

const isStep = (s: string | undefined): s is StepId => s === "done" || STEPS.some((x) => x === s);

const STEP_VIEWS: Record<StepId, () => ReactNode> = {
  business: StepBusiness,
  details: StepDetails,
  accounts: StepAccounts,
  data: StepBringData,
  done: StepDone,
};

function stateText(i: number, current: number): string {
  if (i < current) return "Done";
  return i === current ? "Current step" : "Not started";
}

/** "Step n of 4" and the progress list, every state in words. */
function Progress({ step }: { step: StepId }) {
  const { company } = useCompany();
  const current = step === "done" ? STEPS.length : STEPS.indexOf(step);
  // Step 1 sets up a new business unless the open one is the untouched first-run business.
  const named = step === "business" ? setupTarget(company) : company;
  return (
    <aside className="mb-onboarding__side" aria-label="Setup progress">
      <p className="mb-muted">Setting up</p>
      <p className="mb-onboarding__name">{named?.name ?? "Your business"}</p>
      <p className="mb-onboarding__count">{step === "done" ? "Setup complete" : `Step ${current + 1} of 4`}</p>
      <ol className="mb-onboarding__steps">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className={i === current ? "is-current" : undefined}
          >
            <span className="mb-onboarding__step-name">{STEP_LABELS[s]}</span>
            <span className="mb-onboarding__step-state">{stateText(i, current)}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/**
 * Where setup resumes when the URL names no step (or one that needs a business there isn't): no business → 1, no
 * accounts → 3, else 4. Null while the accounts load.
 */
function useResumeStep(): StepId | null {
  const { company } = useCompany();
  const accounts = useSourceAccounts();
  if (!company) return "business";
  if (accounts.error) return "accounts";
  if (!accounts.data) return null;
  return accounts.data.some((a) => !a.archived) ? "data" : "accounts";
}

/** `/onboarding/:step`: the setup wizard, without the left nav. The URL's step wins when it names one. */
export function OnboardingFlow() {
  const { step } = useParams();
  const { company, isLoading } = useCompany();
  const resume = useResumeStep();
  if (isLoading) return <p className="mb-report__loading">Loading…</p>;
  // The mirror is Mercury's read-only copy: nothing to set up there.
  if (company?.kind === "mirror") return <Navigate to="/" replace />;
  const wanted = isStep(step) && (company !== null || step === "business") ? step : null;
  if (wanted === null) {
    if (resume === null) return <p className="mb-report__loading">Loading…</p>;
    return <Navigate to={stepPath(resume)} replace />;
  }
  const View = STEP_VIEWS[wanted];
  return (
    <div className="mb-onboarding">
      <div className="mb-onboarding__brand">
        <MaslowLogo size="lg" />
      </div>
      <Progress step={wanted} />
      <div className="mb-onboarding__main">
        <View key={wanted} />
      </div>
    </div>
  );
}
