import { useEffect } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../components/Button";
import { MaslowLogo } from "../../components/MaslowLogo";
import { OpenDemoAction } from "../../components/shell/OpenDemoAction";

/** `/welcome`, when there is no business yet: set one up, or look around the demo first. */
export function WelcomeScreen() {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = "Welcome · Maslow Books";
  }, []);
  return (
    <main className="mb-welcome" id="main">
      <MaslowLogo size="lg" />
      <h1 className="mb-welcome__title">Welcome to Maslow Books</h1>
      <p className="mb-welcome__lead">
        Keep your business's books on this Mac. Bring in bank and card statements; each one is checked against its own
        totals before anything is added.
      </p>
      <div className="mb-welcome__actions">
        <Button variant="primary" size="lg" onClick={() => navigate("/onboarding/business")}>
          Set up your business
        </Button>
        <OpenDemoAction />
      </div>
    </main>
  );
}
