import { useState } from "react";
import { useApplyMercuryProfile, useMercuryProfileSuggestion } from "../../../api/hooks";
import type { MercuryProfileField, MercuryProfileSuggestion, ProfileField } from "../../../api/types";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { screenError } from "../../../components/loadState";
import { useToast } from "../../../components/Toast";

const LABELS: Record<MercuryProfileField, string> = {
  legalName: "Legal business name",
  tradeName: "Trade name (DBA)",
  ein: "EIN",
  addressStreet: "Street",
  addressCity: "City",
  addressState: "State",
  addressZip: "ZIP code",
};

/** Mercury's API has none of these (spec §8): the owner fills them in. */
const FILL_YOURSELF = [
  "Legal structure",
  "Tax classification",
  "State of formation",
  "Date formed",
  "Business activity code (NAICS)",
  "Registered to do business in",
];

const isMercuryField = (f: ProfileField): f is MercuryProfileField => f in LABELS;

type Row = MercuryProfileSuggestion["fields"][number] & { field: MercuryProfileField };

function SuggestionTable(props: {
  rows: Row[];
  chosen: Set<MercuryProfileField>;
  toggle: (f: MercuryProfileField) => void;
}) {
  return (
    <table className="mb-mini-table mb-mercury__table">
      <thead>
        <tr>
          <th scope="col">Use</th>
          <th scope="col">Field</th>
          <th scope="col">Current</th>
          <th scope="col">From Mercury</th>
        </tr>
      </thead>
      <tbody>
        {props.rows.map((r) => (
          <tr key={r.field}>
            <td>
              <input
                type="checkbox"
                aria-label={`Use Mercury's ${LABELS[r.field]}`}
                checked={props.chosen.has(r.field)}
                onChange={() => props.toggle(r.field)}
              />
            </td>
            <th scope="row">{LABELS[r.field]}</th>
            <td className={r.masked ? "mb-num" : undefined}>{r.current ?? "Not set"}</td>
            <td className={r.masked ? "mb-num" : undefined}>{r.mercury}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The table and choices once the suggestion is in; fields that are empty now start checked. */
function SuggestionForm({ suggestion, onClose }: { suggestion: MercuryProfileSuggestion; onClose: () => void }) {
  const rows = suggestion.fields.filter((f): f is Row => isMercuryField(f.field));
  const [chosen, setChosen] = useState(() => new Set(rows.filter((r) => r.current === null).map((r) => r.field)));
  const [rename, setRename] = useState(false);
  const apply = useApplyMercuryProfile();
  const toast = useToast();
  const toggle = (f: MercuryProfileField) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (!next.delete(f)) next.add(f);
      return next;
    });
  const save = async () => {
    const fields = rows.map((r) => r.field).filter((f) => chosen.has(f));
    const einToken = fields.includes("ein") ? { einToken: suggestion.einToken } : {};
    const done = await apply.mutateAsync({ fields, renameCompany: rename, ...einToken }).catch(() => null);
    if (!done) return;
    toast.show("Business details updated from Mercury", { tone: "success" });
    onClose();
  };
  const nothing = chosen.size === 0 && !rename;
  return (
    <>
      {rows.length > 0 ? (
        <SuggestionTable rows={rows} chosen={chosen} toggle={toggle} />
      ) : (
        <p>Your business details already match Mercury.</p>
      )}
      {suggestion.companyName ? (
        <label className="mb-settings__check">
          <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} />
          {`Also rename this business to '${suggestion.companyName}'`}
        </label>
      ) : null}
      <h3 className="mb-section-title">Fill these yourself</h3>
      <p className="mb-settings__text">Mercury doesn't share these: {FILL_YOURSELF.join(", ")}.</p>
      <ErrorAlert message={apply.error ? `Could not save: ${apply.error.message}` : null} />
      <div className="mb-dialog__footer">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={apply.isPending || nothing} onClick={() => void save()}>
          {apply.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </>
  );
}

/** Settings → Business details: fill fields from Mercury, choosing row by row. Nothing saves until Save. */
export function FillFromMercuryDialog({ onClose }: { onClose: () => void }) {
  const suggestion = useMercuryProfileSuggestion();
  const failed = screenError(suggestion);
  return (
    <Dialog open onClose={onClose} title="Fill from Mercury" size="lg">
      {failed ? <ErrorAlert message={`Could not read Mercury: ${failed.message}`} /> : null}
      {suggestion.data ? (
        <SuggestionForm suggestion={suggestion.data} onClose={onClose} />
      ) : failed ? null : (
        <p className="mb-report__loading">Asking Mercury…</p>
      )}
    </Dialog>
  );
}
