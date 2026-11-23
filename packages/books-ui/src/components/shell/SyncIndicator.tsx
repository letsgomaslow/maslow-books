import { Link } from "react-router";
import { useMercuryConnection, useMercurySyncStatus } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { indicatorText } from "../../screens/settings/mercury/syncText";

/**
 * The header's sync line for a connected working business: "Synced 2 h ago" or "Sync paused — see Settings", as
 * text that links to Settings. Nothing for the mirror, a demo, or before a token is saved.
 */
export function SyncIndicator({ now = new Date() }: { now?: Date }) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  const connected = working && connection.data?.connected === true;
  const status = useMercurySyncStatus(connected);
  if (!connected || !status.data) return null;
  return (
    <Link className="mb-sync-indicator" to="/settings">
      {indicatorText(status.data, now)}
    </Link>
  );
}
