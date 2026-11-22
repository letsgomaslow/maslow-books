import { useState } from "react";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { CreateBusinessDialog } from "../../components/shell/CreateBusinessDialog";
import { PageHeader } from "../../components/shell/PageHeader";

/** Stand-in for the welcome screen (Plan 3 Task 26): shown when there is no business yet. */
export function WelcomeScreen() {
  const [creating, setCreating] = useState(false);
  return (
    <main className="mb-welcome" id="main">
      <PageHeader title="Welcome to Maslow Books" />
      <EmptyState
        title="No business yet"
        description="Create a business to start its books. Guided setup arrives in a later update."
        action={
          <Button variant="primary" onClick={() => setCreating(true)}>
            Create a business
          </Button>
        }
      />
      {creating ? <CreateBusinessDialog onClose={() => setCreating(false)} /> : null}
    </main>
  );
}

/** Stand-in for the onboarding wizard (Plan 3 Task 26); onboarding stays unfinished until the wizard runs. */
export function OnboardingScreen() {
  return (
    <>
      <PageHeader title="Set up your business" />
      <EmptyState
        title="Guided setup is coming"
        description="The setup steps (business details, accounts, first import) arrive in a later update. Your books are ready to use from the left menu."
      />
    </>
  );
}
