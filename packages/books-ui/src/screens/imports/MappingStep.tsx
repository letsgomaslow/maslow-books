import { type FormEvent, useId, useState } from "react";
import { useNavigate } from "react-router";
import { useApplyImportMapping } from "../../api/hooks";
import type { CsvDateFormat, CsvMapping, CsvPreview } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { DiscardAndRestart, isRemapRefusal } from "./DiscardAndRestart";
import { DiscardFileDialog } from "./DiscardFileDialog";
import {
  type ColumnRole,
  DATE_FORMATS,
  mappingOf,
  ROLE_LABELS,
  readDate,
  readingsOf,
  rolesOf,
  spellDate,
} from "./mapping";

const ROLES = Object.keys(ROLE_LABELS) as ColumnRole[];

const columnName = (preview: CsvPreview, i: number): string =>
  `Column ${i + 1}${preview.headers[i] ? ` (${preview.headers[i]})` : ""}`;

/** The first 8 rows, with a "holds" select above each column. */
function ColumnTable(props: { preview: CsvPreview; roles: ColumnRole[]; onRole: (i: number, r: ColumnRole) => void }) {
  const { preview, roles } = props;
  return (
    <div className="mb-report__scroll">
      <table className="mb-journal mb-import__mapping" aria-label="First rows of the file">
        <thead>
          <tr>
            {roles.map((role, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns are positions.
              <th key={i} scope="col">
                <select
                  className="mb-select"
                  aria-label={`${columnName(preview, i)} holds`}
                  value={role}
                  onChange={(e) => props.onRole(i, e.target.value as ColumnRole)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <span className="mb-muted">{preview.headers[i] ?? `Column ${i + 1}`}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.sample.map((cells, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sample rows are positions.
            <tr key={r}>
              {roles.map((_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: columns are positions.
                <td key={i}>{cells[i] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The date format, with row 1 read in it; when the file can't tell day from month, also the plain question. */
function DateChoice(props: {
  cell: string;
  ambiguous: boolean;
  value: CsvDateFormat;
  onChange: (f: CsvDateFormat) => void;
}) {
  const id = useId();
  const readings = props.ambiguous ? readingsOf(props.cell) : null;
  const example = readDate(props.cell, props.value);
  return (
    <>
      <div className="mb-field">
        <label htmlFor={id} className="mb-field__label">
          Date format
        </label>
        <select
          id={id}
          className="mb-select"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value as CsvDateFormat)}
        >
          {DATE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <p className="mb-field__hint">
          {example ? `Row 1 reads as ${spellDate(example)}` : `Row 1's date "${props.cell}" doesn't fit this format`}
        </p>
      </div>
      {readings ? (
        <DateQuestion cell={props.cell} readings={readings} value={props.value} onChange={props.onChange} />
      ) : null}
    </>
  );
}

function DateQuestion(props: {
  cell: string;
  readings: { format: CsvDateFormat; label: string }[];
  value: CsvDateFormat;
  onChange: (f: CsvDateFormat) => void;
}) {
  const name = useId();
  const [first, second] = props.readings;
  return (
    <fieldset className="mb-field">
      <legend className="mb-field__label">{`Is ${props.cell.trim()} ${first?.label} or ${second?.label}?`}</legend>
      {props.readings.map((r) => (
        <label key={r.format} className="mb-settings__check">
          <input
            type="radio"
            name={name}
            checked={props.value === r.format}
            onChange={() => props.onChange(r.format)}
          />
          {r.label}
        </label>
      ))}
    </fieldset>
  );
}

function SignChoice(props: {
  value: CsvMapping["signConvention"];
  onChange: (v: CsvMapping["signConvention"]) => void;
}) {
  const name = useId();
  const options: [CsvMapping["signConvention"], string][] = [
    ["moneyInPositive", "Money out is negative"],
    ["moneyOutPositive", "Money out is positive"],
  ];
  return (
    <fieldset className="mb-field">
      <legend className="mb-field__label">In the Amount column</legend>
      {options.map(([v, label]) => (
        <label key={v} className="mb-settings__check">
          <input type="radio" name={name} checked={props.value === v} onChange={() => props.onChange(v)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** First reading only: a file that isn't a statement can be thrown away here, back to the chooser. */
function DiscardFile({ batchId, fileName }: { batchId: string; fileName: string }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <div className="mb-field">
      <p className="mb-field__hint">
        If this file isn't a bank or card statement, discard it and download the CSV from your bank's statements page.
      </p>
      <Button onClick={() => setOpen(true)}>Discard this file</Button>
      {open ? (
        <DiscardFileDialog
          batchId={batchId}
          fileName={fileName}
          onClose={() => setOpen(false)}
          onDiscarded={() => navigate("/import")}
        />
      ) : null}
    </div>
  );
}

const widthOf = (p: CsvPreview): number => Math.max(p.headers.length, ...p.sample.map((r) => r.length));

/**
 * Which columns hold what, for a CSV the reader couldn't map on its own (or "Change columns"): the first rows with a
 * select above each column, the date order, the sign of amounts, and "Remember for this account".
 */
export function MappingStep(props: {
  batchId: string;
  preview: CsvPreview;
  onDone: () => void;
  onCancel?: () => void;
  /** Set on the first reading (not "Change columns"): offers "Discard this file". */
  discard?: { fileName: string };
}) {
  const { preview, batchId } = props;
  const apply = useApplyImportMapping();
  const [roles, setRoles] = useState<ColumnRole[]>(() => rolesOf(preview.mapping, widthOf(preview)));
  const [dateFormat, setDateFormat] = useState(preview.mapping.dateFormat);
  const [signConvention, setSign] = useState(preview.mapping.signConvention);
  const [remember, setRemember] = useState(true);
  const result = mappingOf(roles, preview.mapping, { dateFormat, signConvention });
  const dateCell = preview.sample[0]?.[roles.indexOf("date")] ?? "";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (typeof result === "string") return;
    const done = await apply.mutateAsync({ batchId, mapping: result, saveProfile: remember }).catch(() => null);
    if (done) props.onDone();
  };
  return (
    <form className="mb-import__step" aria-label="Columns" onSubmit={(e) => void submit(e)}>
      <h2 className="mb-section-title">Which columns hold what?</h2>
      <ColumnTable
        preview={preview}
        roles={roles}
        onRole={(i, r) => setRoles((all) => all.map((x, j) => (j === i ? r : x)))}
      />
      <DateChoice cell={dateCell} ambiguous={preview.dateAmbiguous} value={dateFormat} onChange={setDateFormat} />
      {roles.includes("amount") ? <SignChoice value={signConvention} onChange={setSign} /> : null}
      <label className="mb-settings__check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Remember for this account
      </label>
      {typeof result === "string" ? <p className="mb-field__problem">{result}</p> : null}
      <ErrorAlert message={apply.error ? apply.error.message : null} />
      {isRemapRefusal(apply.error) ? <DiscardAndRestart batchId={batchId} /> : null}
      {props.discard ? <DiscardFile batchId={batchId} fileName={props.discard.fileName} /> : null}
      <div className="mb-settings__actions">
        {props.onCancel ? (
          <Button size="lg" onClick={props.onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" variant="primary" size="lg" disabled={typeof result === "string" || apply.isPending}>
          Read the file with these columns
        </Button>
      </div>
    </form>
  );
}
