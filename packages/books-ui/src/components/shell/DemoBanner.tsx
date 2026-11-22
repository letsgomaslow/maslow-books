import { Button } from "../Button";
import { Icon } from "../icons";
import { useDemoMode } from "./demoMode";

export const DEMO_BANNER = "Demo business — sample data, not real books";

/** Above the header whenever a demo business is open; "Exit demo mode" is the way back to real books. */
export function DemoBanner() {
  const demo = useDemoMode();
  return (
    <div className="mb-banner mb-banner--demo" role="note">
      <Icon name="lock" />
      <span>{DEMO_BANNER}</span>
      <Button size="sm" className="mb-banner__action" onClick={demo.exit}>
        Exit demo mode
      </Button>
    </div>
  );
}
