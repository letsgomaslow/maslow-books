import { useState } from "react";
import { useSearchParams } from "react-router";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { HelpTerm } from "../../components/HelpTerm";
import { PageHeader } from "../../components/shell/PageHeader";
import { isIsoDate, todayIso } from "../../format/date";
import { CloseDialog } from "../settings/CloseDialog";
import { ReopenDialog } from "../settings/ReopenDialog";
import { type LockDialog, MonthCloseSection } from "./LockMonth";

/** `?date=` presets the lock date; one that isn't a real date, or is after today, is ignored. */
function presetDate(param: string | null, today: IsoDate): IsoDate | undefined {
  return param !== null && isIsoDate(param) && param <= today ? param : undefined;
}

/** Lock a month (`/month-end/lock`): the books' lock date, with the checklist and the Lock and Unlock dialogs. */
export function LockMonthScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const [dialog, setDialog] = useState<LockDialog | null>(null);
  const [params] = useSearchParams();
  const now = today ?? todayIso();
  return (
    <div className="mb-settings">
      <PageHeader
        title="Lock a month"
        meta={<HelpTerm id="lock" />}
        subtitle="Lock a finished month so nothing in it changes by accident. You can unlock it if you need to."
      />
      {company ? <MonthCloseSection company={company} readOnly={readOnly} onOpen={setDialog} /> : null}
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
