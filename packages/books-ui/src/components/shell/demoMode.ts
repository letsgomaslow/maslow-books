import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { useCompany } from "../../api/provider";
import { withoutCompanyIds } from "./companySwitch";

export interface DemoMode {
  /** A demo business is open in demo mode: only demos are listed, and the demo banner shows. */
  on: boolean;
  /** Opens demo business `companyId` and turns demo mode on (stored per browser). */
  enter(companyId: string): void;
  /** Turns demo mode off and returns to the first real business (or `/welcome` when there is none). */
  exit(): void;
}

/** Demo mode, kept with the selected company (`maslow-books.demoMode`); switching goes through the leave guard. */
export function useDemoMode(): DemoMode {
  const { companies, demoMode, setCompanyId } = useCompany();
  const [, setParams] = useSearchParams();
  const dropIds = useCallback(() => setParams((prev) => withoutCompanyIds(prev), { replace: true }), [setParams]);
  const enter = useCallback((id: string) => setCompanyId(id, dropIds, true), [setCompanyId, dropIds]);
  const exit = useCallback(() => {
    const real = companies.find((c) => !c.isDemo && c.kind === "working") ?? companies.find((c) => !c.isDemo);
    setCompanyId(real?.id ?? "", dropIds, false);
  }, [companies, setCompanyId, dropIds]);
  return useMemo(() => ({ on: demoMode, enter, exit }), [demoMode, enter, exit]);
}
