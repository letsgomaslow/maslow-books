import { type ChangeEvent, type DragEvent, useId, useState } from "react";
import { Link } from "react-router";
import { useAiSettings, useUploadReceipt } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { AiSettings, ReceiptUploadResult } from "../../api/types";
import { PageHeader } from "../../components/shell/PageHeader";
import { BackToSetup } from "../imports/ImportChooser";
import { receiptStatusText } from "./text";

/** Receipts are photos or PDFs. */
export const RECEIPT_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.pdf";
const isReceipt = (name: string): boolean => /\.(png|jpe?g|webp|gif|pdf)$/i.test(name);

export const NO_RECEIPT_PROVIDER_NOTE =
  "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers).";

/** Whether the owner's choices send receipts to a provider that is on (read from settings: nothing is probed). */
export function receiptProviderOn(settings: AiSettings): boolean {
  const id = settings.overrides.receipt ?? settings.defaultProvider;
  return id !== null && id !== undefined && settings.enabled.includes(id);
}

interface UploadItem {
  name: string;
  state: "waiting" | "reading" | "done" | "failed";
  result: ReceiptUploadResult | null;
  error: string | null;
}

function itemText(item: UploadItem): string {
  if (item.state === "waiting") return "Waiting";
  if (item.state === "reading") return "Reading…";
  if (item.state === "failed") return `Failed: ${item.error ?? "the upload failed"}`;
  if (!item.result) return "Uploaded";
  const status = receiptStatusText(item.result);
  return item.result.duplicate ? `Already uploaded · ${status}` : status;
}

/** Uploads receipts one at a time, each read (when a provider is on) and matched before the next. */
function useReceiptUploads() {
  const upload = useUploadReceipt();
  const [items, setItems] = useState<UploadItem[]>([]);
  const update = (i: number, patch: Partial<UploadItem>) =>
    setItems((all) => all.map((item, j) => (j === i ? { ...item, ...patch } : item)));
  const run = async (files: readonly File[]) => {
    setItems(files.map((f) => ({ name: f.name, state: "waiting", result: null, error: null })));
    for (const [i, file] of files.entries()) {
      if (!isReceipt(file.name)) {
        update(i, { state: "failed", error: "Only photos (PNG, JPEG, WebP, GIF) and PDFs can be uploaded here" });
        continue;
      }
      update(i, { state: "reading" });
      try {
        const result = await upload.mutateAsync({ file: { name: file.name, data: file } });
        update(i, { state: "done", result });
      } catch (e) {
        update(i, { state: "failed", error: e instanceof Error ? e.message : null });
      }
    }
  };
  const busy = items.some((i) => i.state === "waiting" || i.state === "reading");
  return { items, run, busy };
}

function UploadList({ items }: { items: UploadItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mb-import__uploads" aria-label="Uploads" aria-live="polite">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name; the list is replaced, not edited.
        <li key={i}>
          <span>{item.name}</span> <span className="mb-muted">{itemText(item)}</span>
        </li>
      ))}
    </ul>
  );
}

/** `/receipts/upload`: photos and PDFs, uploaded in turn, each with its status as text. */
export function ReceiptUpload() {
  const { readOnly } = useCompany();
  const settings = useAiSettings();
  const { items, run, busy } = useReceiptUploads();
  const [over, setOver] = useState(false);
  const inputId = useId();
  const start = (files: File[]) => {
    if (files.length > 0 && !busy && !readOnly) void run(files);
  };
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    start(files);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    start([...e.dataTransfer.files]);
  };
  const noProvider = settings.data !== undefined && !receiptProviderOn(settings.data);
  return (
    <div className="mb-import">
      <PageHeader
        title="Upload receipts"
        actions={
          <>
            <BackToSetup />
            <Link to="/receipts">Receipts inbox</Link>
          </>
        }
      />
      {noProvider ? <p className="mb-import__note">{NO_RECEIPT_PROVIDER_NOTE}</p> : null}
      <section className="mb-import__step" aria-label="Receipt files">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is a pointer shortcut; the file input inside is the keyboard and screen-reader path. */}
        <div
          className={`mb-import__drop${over ? " mb-import__drop--over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <label htmlFor={inputId} className="mb-field__label">
            Choose receipts (PNG, JPEG, WebP, GIF or PDF)
          </label>
          <input
            id={inputId}
            type="file"
            accept={RECEIPT_ACCEPT}
            multiple
            disabled={busy || readOnly}
            onChange={onChange}
          />
          <p className="mb-field__hint">Or drop them here. Each is read and matched to its transaction in turn.</p>
        </div>
        <UploadList items={items} />
      </section>
    </div>
  );
}
