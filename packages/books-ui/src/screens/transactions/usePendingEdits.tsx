import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useBlocker } from "react-router";
import { useRecategorizeMany } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CentsString } from "../../api/types";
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

/**
 * Staged category edits for the Transactions grid (Mercury's "N pending · Save · Discard"), saved as one
 * `PUT …/categorization` per entry. While any are pending (or `splitDirty`: the panel's split editor has
 * unsaved edits, counted as one), leaving the screen, switching company or closing the tab asks first;
 * `prompt` is the dialog to render.
 */
export function usePendingEdits(splitDirty = false) {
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
  const prompt = useLeavePrompt(edits.size + (splitDirty ? 1 : 0), discard);
  return { edits, count: edits.size, stage, unstage, discard, save, saving, prompt };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "Save failed");

/**
 * Saves every staged edit in parallel, as one batch that refreshes the data once; failures stay staged with their
 * error, successes clear.
 */
function useSave(edits: Edits, setEdits: (update: (prev: Edits) => Edits) => void) {
  const recategorize = useRecategorizeMany();
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<{ saved: number; failed: number }> => {
    const list = [...edits.values()];
    setSaving(true);
    const batch = list.map((e) => ({
      entryId: e.entryId,
      splits: [{ ledgerId: e.ledgerId, amountCents: e.amountCents }],
    }));
    let results: PromiseSettledResult<unknown>[];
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
    return { saved: list.length - failed, failed };
  };
  return { save, saving };
}

interface LeaveRequest {
  proceed: () => void;
  cancel: () => void;
}

/** Asks "Discard N unsaved changes?" before an in-app navigation, a company switch or a tab close. */
function useLeavePrompt(count: number, discard: () => void): ReactNode {
  const companyRequest = useCompanyGuard(count);
  // Search-param changes (filters, the panel, the period) stay on this screen: only a new path leaves.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => count > 0 && currentLocation.pathname !== nextLocation.pathname,
  );
  const request: LeaveRequest | null =
    blocker.state === "blocked" ? { proceed: blocker.proceed, cancel: blocker.reset } : companyRequest;
  return (
    <Dialog
      open={request !== null}
      onClose={() => request?.cancel()}
      size="sm"
      title={discardPrompt(count)}
      description="Category or split changes you made have not been saved."
      footer={
        <>
          <Button onClick={() => request?.cancel()}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              discard();
              request?.proceed();
            }}
          >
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
