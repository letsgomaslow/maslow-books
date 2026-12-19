import { type ChangeEvent, type DragEvent, useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useCompany } from "../../api/provider";
import type { ImportStatementKind } from "../../api/types";
import { HelpTerm } from "../../components/HelpTerm";
import { ACCEPTED, type UploadItem, useUpload } from "./useUpload";

const STATE_TEXT: Record<UploadItem["state"], string> = {
  waiting: "Waiting",
  uploading: "Uploading…",
  done: "Uploaded",
  failed: "Failed",
};

/** A file that was already added opens its earlier batch with the "Already added" page (A9). */
const reviewPath = (item: UploadItem): string =>
  `/import/${item.batchId}${item.sameFile === "posted" ? "?reupload=1" : ""}`;

function UploadList({ items }: { items: UploadItem[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mb-import__uploads" aria-label="Uploads" aria-live="polite">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name; the list is replaced, not edited.
        <li key={i}>
          <span>{item.name}</span> <span className="mb-muted">{STATE_TEXT[item.state]}</span>
          {item.error ? <span className="mb-report__error"> {item.error}</span> : null}
          {item.batchId ? (
            <>
              {" "}
              <Link to={reviewPath(item)}>
                {item.sameFile === "posted" ? `Already added: ${item.name}` : `Review ${item.name}`}
              </Link>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The file step: a real file input (keyboard and screen readers) inside a drop zone. Several files are uploaded one
 * after another, one import each; a single file opens its review when uploaded.
 */
export function UploadStep({ kind, sourceAccountId }: { kind: ImportStatementKind; sourceAccountId: string }) {
  const { readOnly } = useCompany();
  const { items, run, busy } = useUpload();
  const navigate = useNavigate();
  const [over, setOver] = useState(false);
  const inputId = useId();
  const start = async (files: File[]) => {
    if (files.length === 0 || busy || readOnly) return;
    const done = await run(files, { sourceAccountId, kind });
    const [only] = done;
    if (done.length === 1 && only?.batchId) navigate(reviewPath(only));
  };
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    void start(files);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    void start([...e.dataTransfer.files]);
  };
  return (
    <section className="mb-import__step" aria-label="Statement files">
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
          Choose statement files (QuickBooks file, CSV or PDF)
        </label>
        <input id={inputId} type="file" accept={ACCEPTED} multiple disabled={busy || readOnly} onChange={onChange} />
        <p className="mb-field__hint">
          Your bank's QuickBooks or Quicken download (.qbo, .qfx, .ofx) <HelpTerm id="bank-file" /> works best: it
          carries the bank's own id for each transaction, so a second download is matched against the first. A CSV works
          too. PDF statements can be read, but check them more carefully.
        </p>
        <p className="mb-field__hint">Or drop them here. Each file becomes its own import, uploaded in turn.</p>
      </div>
      <UploadList items={items} />
    </section>
  );
}
