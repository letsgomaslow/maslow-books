import { useState } from "react";
import { useAccountantWords, useTaxMoney } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { PageHeader } from "../../components/shell/PageHeader";
import { todayIso } from "../../format/date";
import { TaxMoneyPanel, TaxMoneySection, TaxMoneyYearPicker, useTaxMoneyForm } from "../settings/TaxMoneySection";
import { TaxMoneyCoach } from "./TaxMoneyCoach";

const subtitle = (who: string): string =>
  `Money for taxes, kept apart so the due dates aren't a surprise. The amounts come from ${who}.`;

/**
 * Tax money (`/taxes/tax-money`, spec §10.2): the next payment and the year's dates with Mark paid, then what was
 * entered (the set-aside plan). "Change amounts" edits the account, the rate and the amounts in a side panel.
 */
export function TaxMoneyScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const { who } = useAccountantWords();
  const now = today ?? todayIso();
  const [year, setYear] = useState<number | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const form = useTaxMoneyForm(year);
  // Partnerships aren't tracked (ruling T21): no year to choose. Shown only once that is known (not while loading),
  // from the default year's read, which stays put while another year loads (the classification is the same).
  const tracked = useTaxMoney().data?.tracked === true;
  return (
    <div className="mb-taxmoney">
      <PageHeader title="Tax money" subtitle={subtitle(who)} />
      {company ? (
        <>
          {form.shown === undefined || !tracked ? null : (
            <div className="mb-taxmoney__controls">
              <TaxMoneyYearPicker shown={form.shown} today={now} onChange={setYear} />
            </div>
          )}
          <TaxMoneyCoach
            year={year}
            today={now}
            readOnly={readOnly}
            onChangeAmounts={form.data ? () => setEditing(true) : null}
            plan={<TaxMoneySection readOnly={readOnly} year={year} />}
          />
          <TaxMoneyPanel open={editing && !readOnly} onClose={() => setEditing(false)} year={year} />
        </>
      ) : null}
    </div>
  );
}
