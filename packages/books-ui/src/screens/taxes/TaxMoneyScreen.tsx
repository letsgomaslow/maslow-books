import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { PageHeader } from "../../components/shell/PageHeader";
import { todayIso } from "../../format/date";
import { TaxMoneySection } from "../settings/TaxMoneySection";

/** Tax money (`/taxes/tax-money`): the tax account, set-aside rate and the amounts from the tax professional. */
export function TaxMoneyScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  return (
    <div className="mb-settings">
      <PageHeader
        title="Tax money"
        subtitle="Set aside money for taxes using the amounts your CPA gives you. Maslow Books doesn't calculate tax."
      />
      {company ? <TaxMoneySection readOnly={readOnly} today={today ?? todayIso()} /> : null}
    </div>
  );
}
