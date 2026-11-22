import { useId } from "react";
import { useCompany } from "../../api/provider";
import { formatDate } from "../../format/date";

/** Header company switcher (Working books / Mercury mirror), with the close date as context. */
export function CompanySwitcher() {
  const id = useId();
  const { company, companies, setCompanyId } = useCompany();
  if (!company) return null;
  return (
    <div className="mb-company">
      <label htmlFor={id} className="mb-sr-only">
        Company
      </label>
      <select id={id} className="mb-select" value={company.id} onChange={(e) => setCompanyId(e.target.value)}>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.kind === "mirror" ? `${c.name} (read-only)` : c.name}
          </option>
        ))}
      </select>
      <span className="mb-company__meta">
        {company.closeDate ? `Closed through ${formatDate(company.closeDate, "long")}` : "No closed periods"}
      </span>
    </div>
  );
}
