import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useCompany } from "../../api/provider";
import { Button } from "../../components/Button";
import { useDemoMode } from "../../components/shell/demoMode";

/** "Explore the demo business": opens the demo there is (creating one arrives with demo seeding). */
function ExploreDemo() {
  const { companies } = useCompany();
  const demo = useDemoMode();
  const navigate = useNavigate();
  const first = companies.find((c) => c.isDemo);
  if (!first) return null;
  return (
    <Button
      onClick={() => {
        demo.enter(first.id);
        navigate("/");
      }}
    >
      Explore the demo business
    </Button>
  );
}

/** `/welcome`, when there is no business yet: set one up, or look around the demo first. */
export function WelcomeScreen() {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = "Welcome · Maslow Books";
  }, []);
  return (
    <main className="mb-welcome" id="main">
      <span className="mb-brand__mark" aria-hidden="true" />
      <h1 className="mb-welcome__title">Welcome to Maslow Books</h1>
      <p className="mb-welcome__lead">
        Keep your business's books on this Mac. Bring in bank and card statements; every number ties out before it
        lands.
      </p>
      <div className="mb-welcome__actions">
        <Button variant="primary" onClick={() => navigate("/onboarding/business")}>
          Set up your business
        </Button>
        <ExploreDemo />
      </div>
    </main>
  );
}
