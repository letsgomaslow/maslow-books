import { useCompany } from "../api/provider";
import { formatDate } from "../format/date";
import { Icon } from "./icons";

/** "Locked through …. Transactions on or before this date can't change.", shown on an entry in a locked period. */
export function ClosedPeriodNote() {
  const closeDate = useCompany().company?.closeDate;
  return (
    <p className="mb-entry__note">
      <Icon name="lock" />
      {`Locked through ${closeDate ? formatDate(closeDate, "long") : "—"}. Transactions on or before this date can't change.`}
    </p>
  );
}
