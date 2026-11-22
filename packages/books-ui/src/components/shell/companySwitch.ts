import { useCallback } from "react";
import { useSearchParams } from "react-router";
import { useCompany } from "../../api/provider";

/**
 * URL params holding record ids that exist in one company only: the entry panel (`entry`), the correction dialog
 * (`correct`), the Transactions `category` / `account` filters, the general ledger's or chart's `ledger` (and the
 * GL `page` within it). The period, tabs, review and method filters mean the same in either company and stay.
 */
export const COMPANY_ID_PARAMS = ["entry", "correct", "category", "account", "ledger", "page"] as const;

/** `params` without the company-specific ids. */
export function withoutCompanyIds(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of COMPANY_ID_PARAMS) out.delete(key);
  return out;
}

/**
 * Switches company and, once the switch goes ahead, drops the other company's ids from the URL (replacing the
 * history entry, so Back never restores them under the new company). Opening a demo turns demo mode on; any
 * other business turns it off. `then` runs after the switch (never when the leave guard cancels it).
 */
export function useSwitchCompany(): (id: string, then?: () => void) => void {
  const { setCompanyId, companies } = useCompany();
  const [, setParams] = useSearchParams();
  return useCallback(
    (id: string, then?: () => void) => {
      const isDemo = companies.find((c) => c.id === id)?.isDemo === true;
      setCompanyId(
        id,
        () => {
          setParams((prev) => withoutCompanyIds(prev), { replace: true });
          then?.();
        },
        isDemo,
      );
    },
    [setCompanyId, setParams, companies],
  );
}
