import { useCallback, useEffect, useRef, useState } from "react";
import type { CentsString } from "../../api/types";
import type { DrillTarget } from "./DrillDrawer";
import type { ModelColumn, ModelRow } from "./model";

/** The open drill target; closing puts focus back on the cell that opened it. */
export function useDrill() {
  const [target, setTarget] = useState<DrillTarget | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (target || !trigger.current) return;
    if (trigger.current.isConnected) trigger.current.focus();
    trigger.current = null;
  }, [target]);
  const open = useCallback((row: ModelRow, column: ModelColumn, value: CentsString, el: HTMLElement) => {
    if (!row.drill) return;
    trigger.current = el;
    setTarget({ row, column, value, mode: row.drill });
  }, []);
  const close = useCallback(() => setTarget(null), []);
  return { target, open, close };
}
