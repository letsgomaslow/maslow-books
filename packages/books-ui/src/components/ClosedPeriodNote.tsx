import { useCompany } from "../api/provider";
import { formatDate } from "../format/date";
import { Icon } from "./icons";

/** "This period is closed (books closed through …)", shown on an entry in a locked period. */
export function ClosedPeriodNote() {
  const closeDate = useCompany().company?.closeDate;
  return (
    <p className="mb-entry__note">
      <Icon name="lock" />
      {`This period is closed (books closed through ${closeDate ? formatDate(closeDate, "long") : "—"})`}
    </p>
  );
}
