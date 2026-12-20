import { useState } from "react";
import { useUploadStatement } from "../../api/hooks";
import type { ImportStatementKind } from "../../api/types";

export type UploadState = "waiting" | "uploading" | "done" | "failed";

export interface UploadItem {
  name: string;
  state: UploadState;
  batchId: string | null;
  error: string | null;
  /** The file was brought in before: `batchId` is that earlier batch, and nothing new was staged. */
  sameFile?: "posted" | "waiting";
}

/**
 * Only statements are taken here (receipts have their own upload): the bank's QuickBooks or Quicken file (.qbo, .qfx,
 * .ofx), a CSV or a PDF. The server reads the bytes to tell which (content decides, not the name).
 */
export const ACCEPTED = ".qbo,.qfx,.ofx,.csv,.pdf";
const isStatement = (name: string): boolean => /\.(qbo|qfx|ofx|csv|pdf)$/i.test(name);

/**
 * Uploads statement files one at a time, one batch each, and tracks each file's state. Files that aren't a bank's
 * QuickBooks file, a CSV or a PDF are marked failed without being sent.
 */
export function useUpload() {
  const upload = useUploadStatement();
  const uploadOne = async (
    file: File,
    target: { sourceAccountId: string; kind: ImportStatementKind },
    started: () => void,
  ): Promise<UploadItem> => {
    if (!isStatement(file.name)) {
      return {
        name: file.name,
        state: "failed",
        batchId: null,
        error: "Only your bank's QuickBooks file (.qbo, .qfx, .ofx), CSV or PDF statements can be brought in here",
      };
    }
    started();
    try {
      const { batchId, sameFile } = await upload.mutateAsync({ ...target, file: { name: file.name, data: file } });
      return { name: file.name, state: "done", batchId, error: null, sameFile };
    } catch (e) {
      return {
        name: file.name,
        state: "failed",
        batchId: null,
        error: e instanceof Error ? e.message : "The upload failed",
      };
    }
  };
  const [items, setItems] = useState<UploadItem[]>([]);
  const update = (i: number, patch: Partial<UploadItem>) =>
    setItems((all) => all.map((item, j) => (j === i ? { ...item, ...patch } : item)));
  const run = async (files: readonly File[], target: { sourceAccountId: string; kind: ImportStatementKind }) => {
    setItems(files.map((f) => ({ name: f.name, state: "waiting", batchId: null, error: null })));
    const done: UploadItem[] = [];
    for (const [i, file] of files.entries()) {
      const item = await uploadOne(file, target, () => update(i, { state: "uploading" }));
      update(i, item);
      done.push(item);
    }
    return done;
  };
  return { items, run, busy: items.some((i) => i.state === "uploading" || i.state === "waiting") };
}
