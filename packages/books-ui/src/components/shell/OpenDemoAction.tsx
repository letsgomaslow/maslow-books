import { useCallback, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useOpenDemo } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { ErrorAlert } from "../ErrorAlert";
import { withoutCompanyIds } from "./companySwitch";

export interface DemoOpener {
  /** Opens the Demo business (building it the first time; `reset` builds it again), in demo mode, on its Home. */
  run: (reset?: boolean) => Promise<boolean>;
  pending: boolean;
  error: Error | null;
}

/** `POST /companies/demo`, then demo mode on with the demo selected, then Home. Resolves whether it opened. */
export function useDemoOpener(): DemoOpener {
  const open = useOpenDemo();
  const { setCompanyId } = useCompany();
  const [, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { mutateAsync } = open;
  // One build at a time: a second choice while the first is out would build a second demo.
  const inFlight = useRef(false);
  const run = useCallback(
    async (reset = false) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      const company = await mutateAsync(reset ? { reset: true } : {})
        .catch(() => null)
        .finally(() => {
          inFlight.current = false;
        });
      if (!company) return false;
      // The other business's record ids leave the URL with the switch; demo mode turns on with it.
      const then = () => {
        setParams((prev) => withoutCompanyIds(prev), { replace: true });
        navigate("/");
      };
      setCompanyId(company.id, then, true);
      return true;
    },
    [mutateAsync, setCompanyId, setParams, navigate],
  );
  return { run, pending: open.isPending, error: open.error };
}

/** "Explore the demo business" (the welcome screen): builds it on first use; a failure shows beside the button. */
export function OpenDemoAction() {
  const opener = useDemoOpener();
  return (
    <>
      <Button size="lg" disabled={opener.pending} onClick={() => void opener.run()}>
        {opener.pending ? "Building the demo business…" : "Explore the demo business"}
      </Button>
      <ErrorAlert message={opener.error ? `Could not open the demo business: ${opener.error.message}` : null} />
    </>
  );
}

/** "Reset demo": asks first, since everything done in the demo is deleted; real businesses are never touched. */
export function ResetDemoDialog({ onClose }: { onClose: () => void }) {
  const opener = useDemoOpener();
  const [failed, setFailed] = useState(false);
  const reset = async () => {
    setFailed(false);
    if (await opener.run(true)) onClose();
    else setFailed(true);
  };
  const close = () => {
    if (!opener.pending) onClose();
  };
  const footer = (
    <>
      <Button onClick={close} disabled={opener.pending}>
        Cancel
      </Button>
      <Button variant="primary" disabled={opener.pending} onClick={() => void reset()}>
        {opener.pending ? "Resetting…" : "Reset demo"}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      onClose={close}
      size="sm"
      title="Reset the demo business?"
      description="Everything changed in the demo is deleted, and it is built again from the same sample data. Your own businesses are not touched."
      footer={footer}
    >
      <ErrorAlert message={failed && opener.error ? `Could not reset the demo: ${opener.error.message}` : null} />
    </Dialog>
  );
}
