import { useState } from "react";
import { useSearchParams } from "react-router";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { HelpTerm } from "../../components/HelpTerm";
import { PageHeader } from "../../components/shell/PageHeader";
import { isIsoDate, todayIso } from "../../format/date";
import { monthName } from "../home/needsYouText";
import { CloseDialog, previousMonthEnd } from "../settings/CloseDialog";
import { ReopenDialog } from "../settings/ReopenDialog";
import { type LockDialog, MonthCloseSection } from "./LockMonth";
import { WrapUpChecklist } from "./WrapUpChecklist";

/** `?date=` presets the lock date; one that isn't a real date, or is after today, is ignored. */
function presetDate(param: string | null, today: IsoDate): IsoDate | undefined {
  return param !== null && isIsoDate(param) && param <= today ? param : undefined;
}

/** Wrap up a month (`/month-end/lock`): the books' lock date, the checklist and the Lock and Unlock dialogs. */
export function LockMonthScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const [dialog, setDialog] = useState<LockDialog | null>(null);
  const [params] = useSearchParams();
  const now = today ?? todayIso();
  // The month the Lock button closes (the dialog opens on the same date); none when the books are already locked past it.
  const date = presetDate(params.get("date"), now) ?? previousMonthEnd(now);
  const offered = company && !(company.closeDate && date <= company.closeDate) ? date : null;
  const month = offered ? monthName(offered, now) : null;
  return (
    <div className="mb-settings">
      <PageHeader
        title={month ? `Wrap up ${month}` : "Wrap up a month"}
        meta={<HelpTerm id="lock" />}
        subtitle="Lock a finished month so nothing in it changes by accident. You can unlock it if you need to."
      />
      {company ? <MonthCloseSection company={company} readOnly={readOnly} month={month} onOpen={setDialog} /> : null}
      {offered && month ? <WrapUpChecklist to={offered} month={month} closeDate={company?.closeDate ?? null} /> : null}
      {dialog === "close" ? (
        <CloseDialog
          today={now}
          initialDate={presetDate(params.get("date"), now)}
          readOnly={readOnly}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "reopen" && company?.closeDate && !readOnly ? (
        <ReopenDialog
          closeDate={company.closeDate}
          taxesFiledThrough={company.taxesFiledThrough}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
