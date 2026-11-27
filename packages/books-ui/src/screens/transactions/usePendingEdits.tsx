import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type Location, useBlocker, useLocation } from "react-router";
import { useRecategorizeMany } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CategorizationSnapshot, CentsString } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";

/** A category chosen in the grid but not saved yet: one split for the entry's full amount. */
export interface PendingEdit {
  entryId: string;
  /** Names the row in messages (its description). */
  label: string;
  ledgerId: string;
  ledgerName: string;
  /** The single split, opposite the row's bank line (`−amount`), debit-positive. */
  amountCents: CentsString;
  /** Why the last Save failed for this entry; cleared when it is staged again. */
  error?: string;
}

/** The brief's wording, verbatim for every N. */
export const discardPrompt = (n: number): string => `Discard ${n} unsaved changes?`;

type Edits = Map<string, PendingEdit>;

/** The split prompt's wording (the panel's own guard asks the same). */
export const SPLIT_DISCARD_PROMPT = "Discard unsaved split changes?";

/**
 * Staged category edits for the Transactions grid (Mercury's "N pending · Save · Discard"), saved as one
 * `PUT …/categorization` per entry. While any are pending (or the panel's split editor has unsaved edits, reported
 * through `setSplitDirty` and counted as one), leaving the screen, switching company or closing the tab asks
 * first; while the split editor is dirty, so does any navigation that changes the `entry` param (Back, Forward, an
 * edited URL). `prompt` is the dialog to render.
 */
export function usePendingEdits() {
  const split = useSplitDirty();
  const [edits, setEdits] = useState<Edits>(() => new Map());
  const stage = useCallback((list: PendingEdit[]) => {
    setEdits((prev) => {
      const next = new Map(prev);
      for (const edit of list) next.set(edit.entryId, { ...edit, error: undefined });
      return next;
    });
  }, []);
  const unstage = useCallback((entryId: string) => {
    setEdits((prev) => {
      const next = new Map(prev);
      next.delete(entryId);
      return next;
    });
  }, []);
  const discard = useCallback(() => setEdits(new Map()), []);
  const { company } = useCompany();
  // Edits belong to one company's entries: never carry them across a switch.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the company id changes
  useEffect(() => discard(), [company?.id, discard]);
  const { save, saving } = useSave(edits, setEdits);
  const prompt = useLeavePrompt(edits.size + (split.dirty ? 1 : 0), discard, split.ref);
  return { edits, count: edits.size, stage, unstage, discard, save, saving, prompt, setSplitDirty: split.set };
}

/**
 * Whether the panel's split editor is dirty, as state (for the prompt's count) and as a ref the navigation blocker
 * reads at navigation time: the panel's own guard reports "clean" and navigates in the same event, before React
 * re-renders, and the blocker must already see it.
 */
function useSplitDirty() {
  const [dirty, setDirty] = useState(false);
  const ref = useRef(false);
  const set = useCallback((next: boolean) => {
    ref.current = next;
    setDirty(next);
  }, []);
  return { dirty, ref, set };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "Save failed");

export interface SaveResult {
  saved: number;
  failed: number;
  savedEdits: PendingEdit[];
  /** The saved entries' categorizations before the save, for Undo. */
  priors: CategorizationSnapshot[];
}

/**
 * Saves every staged edit in parallel, as one batch that refreshes the data once; failures stay staged with their
 * error, successes clear.
 */
function useSave(edits: Edits, setEdits: (update: (prev: Edits) => Edits) => void) {
  const recategorize = useRecategorizeMany();
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<SaveResult> => {
    const list = [...edits.values()];
    setSaving(true);
    const batch = list.map((e) => ({
      entryId: e.entryId,
      splits: [{ ledgerId: e.ledgerId, amountCents: e.amountCents }],
    }));
    let results: PromiseSettledResult<{ prior: CategorizationSnapshot }>[];
    try {
      results = await recategorize.mutateAsync(batch);
    } catch (e) {
      // Refused before any request (no company, the read-only mirror): every edit failed.
      results = list.map(() => ({ status: "rejected", reason: e }));
    }
    setSaving(false);
    setEdits((prev) => {
      const next = new Map(prev);
      results.forEach((result, i) => {
        const edit = list[i];
        // An edit re-staged while saving is newer than what was sent: keep it as it is.
        if (!edit || next.get(edit.entryId) !== edit) return;
        if (result.status === "fulfilled") next.delete(edit.entryId);
        else next.set(edit.entryId, { ...edit, error: messageOf(result.reason) });
      });
      return next;
    });
    const failed = results.filter((r) => r.status === "rejected").length;
    const savedEdits = list.filter((_, i) => results[i]?.status === "fulfilled");
    const priors = results.flatMap((r) => (r.status === "fulfilled" && r.value?.prior ? [r.value.prior] : []));
    return { saved: list.length - failed, failed, savedEdits, priors };
  };
  return { save, saving };
}

interface LeaveRequest {
  proceed: () => void;
  cancel: () => void;
}

const entryOf = (l: Pick<Location, "search">): string | null => new URLSearchParams(l.search).get("entry");

/**
 * Asks "Discard N unsaved changes?" before an in-app navigation to another screen, a company switch or a tab
 * close; and "Discard unsaved split changes?" before a navigation that changes or drops the `entry` param while
 * the split editor is dirty (that one leaves the staged grid edits alone).
 */
function useLeavePrompt(count: number, discard: () => void, splitDirty: RefObject<boolean>): ReactNode {
  const companyRequest = useCompanyGuard(count);
  const { pathname } = useLocation();
  // Other search-param changes (filters, the period) stay on this screen with the panel open.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (currentLocation.pathname !== nextLocation.pathname) return count > 0;
    return splitDirty.current && entryOf(currentLocation) !== entryOf(nextLocation);
  });
  const blocked = blocker.state === "blocked" ? blocker : null;
  const splitOnly = blocked !== null && blocked.location.pathname === pathname;
  const request: LeaveRequest | null = blocked ? { proceed: blocked.proceed, cancel: blocked.reset } : companyRequest;
  const confirm = () => {
    if (!splitOnly) discard();
    splitDirty.current = false;
    request?.proceed();
  };
  return (
    <Dialog
      open={request !== null}
      onClose={() => request?.cancel()}
      size="sm"
      title={splitOnly ? SPLIT_DISCARD_PROMPT : discardPrompt(count)}
      description={
        splitOnly
          ? "The split changes you made to this transaction have not been saved."
          : "Category or split changes you made have not been saved."
      }
      footer={
        <>
          <Button onClick={() => request?.cancel()}>Cancel</Button>
          <Button variant="primary" onClick={confirm}>
            Discard changes
          </Button>
        </>
      }
    />
  );
}

/** While edits are pending: a company switch becomes a request to confirm, and closing the tab asks. */
function useCompanyGuard(count: number): LeaveRequest | null {
  const { setLeaveGuard } = useCompany();
  const [request, setRequest] = useState<LeaveRequest | null>(null);
  useEffect(() => {
    if (count === 0) return;
    setLeaveGuard((proceed) =>
      setRequest({
        proceed: () => {
          setRequest(null);
          proceed();
        },
        cancel: () => setRequest(null),
      }),
    );
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [count, setLeaveGuard]);
  return request;
}
