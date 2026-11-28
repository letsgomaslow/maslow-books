import { type FormEvent, type ReactNode, useId, useState } from "react";
import { ApiError } from "../../api/client";
import { useUpdateBusinessProfile } from "../../api/hooks";
import type { BusinessProfile, UsState } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { SelectField, TextField } from "../chart/fields";
import {
  type Draft,
  type DraftField,
  draftErrors,
  draftOf,
  type FieldErrors,
  LEGAL_STRUCTURE_LABELS,
  patchOf,
  TAX_CLASSIFICATION_LABELS,
  US_STATE_CODES,
  US_STATE_NAMES,
} from "./businessProfile";

/** Spec §5.9: what the form is for, once, at the top. */
const DETAILS_HINT = "Your CPA needs your legal name, tax ID and address. The rest is optional.";

const TAX_HINT =
  "The form your business files its taxes on. An LLC can elect to be taxed as an S corporation. The form number " +
  "is on the first page of last year's return.";
const NAICS_HINT = "The 6-digit code on your tax return describing what your business does.";
const STATES_HINT = "Include your formation state and any state where you registered as a foreign entity.";

const options = (labels: Record<string, string>): [string, string][] => [["", "Not set"], ...Object.entries(labels)];
const STATE_OPTIONS = options(US_STATE_NAMES);

/**
 * Field errors from a 400's `details.issues` (zod's shape, which the server also uses for engine refusals), or null
 * when any issue names no field of this form: then the message is shown above the buttons instead.
 */
function serverFieldErrors(e: unknown, fields: readonly string[]): FieldErrors | null {
  if (!(e instanceof ApiError) || e.code !== "VALIDATION_ERROR") return null;
  const issues = (e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [];
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const field = issue.path.split(".")[0] ?? "";
    if (!fields.includes(field)) return null;
    errors[field as DraftField] = issue.message;
  }
  return Object.keys(errors).length > 0 ? errors : null;
}

/** Saves only what changed; a field refusal lands beside its field, anything else above the buttons. */
function useSaveProfile(profile: BusinessProfile, onDone: () => void) {
  const update = useUpdateBusinessProfile();
  const toast = useToast();
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const save = (draft: Draft) => {
    setError(null);
    // `mutateAsync`: the save's refresh reloads the profile, and the form is keyed by it, so this form can be
    // replaced before the write settles (sooner when a slower query, such as the header's Needs you count, is
    // refreshed too); `mutate`'s own callbacks would then never run, and the step would never move on.
    void update.mutateAsync(patchOf(profile, draft)).then(
      () => {
        toast.show("Business details saved", { tone: "success" });
        onDone();
      },
      (e: Error) => {
        const fields = serverFieldErrors(e, Object.keys(draft));
        if (fields) setServerErrors(fields);
        else setError(e.message);
      },
    );
  };
  const clear = (field: DraftField) => setServerErrors(({ [field]: _, ...rest }) => rest);
  return { save, serverErrors, clear, error, pending: update.isPending };
}

/** The onboarding wizard's footer: its own buttons instead of Cancel, and a submit that continues when nothing changed. */
export interface ProfileFormActions {
  submitLabel: string;
  /** Shown before the submit button (Back, Skip for now). */
  before: ReactNode;
}

interface BusinessProfileFormProps {
  profile: BusinessProfile;
  /** After a save (or Cancel); with `actions`, also when submitted with nothing changed. */
  onDone: () => void;
  actions?: ProfileFormActions;
}

/** Edit the business details. Every field is optional; Save enables once something changed and nothing is invalid. */
export function BusinessProfileForm({ profile, onDone, actions }: BusinessProfileFormProps) {
  const [draft, setDraft] = useState(() => draftOf(profile));
  const saver = useSaveProfile(profile, onDone);
  const errors: FieldErrors = { ...saver.serverErrors, ...draftErrors(draft) };
  const changed = Object.keys(patchOf(profile, draft)).length > 0;
  const valid = Object.keys(errors).length === 0 && !saver.pending;
  const ready = (changed || actions !== undefined) && valid;
  const set = <K extends DraftField>(field: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [field]: value }));
    saver.clear(field);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    if (changed) saver.save(draft);
    else onDone();
  };
  const props = { draft, errors, set };
  return (
    <form className="mb-ledger-form mb-profile-form" onSubmit={onSubmit} noValidate>
      <p className="mb-field__hint">{DETAILS_HINT}</p>
      <IdentityFields {...props} />
      <TaxFields {...props} />
      <AddressFields {...props} />
      <StatesField
        selected={draft.registeredStates}
        problem={errors.registeredStates}
        onChange={(s) => set("registeredStates", s)}
      />
      <ErrorAlert message={saver.error} />
      <div className="mb-form-actions">
        {actions ? actions.before : <Button onClick={onDone}>Cancel</Button>}
        <Button type="submit" variant="primary" disabled={!ready}>
          {saver.pending ? "Saving…" : (actions?.submitLabel ?? "Save")}
        </Button>
      </div>
    </form>
  );
}

interface FieldsProps {
  draft: Draft;
  errors: FieldErrors;
  set: <K extends DraftField>(field: K, value: Draft[K]) => void;
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="mb-profile-form__group">
      <legend className="mb-section-title">{legend}</legend>
      <div className="mb-ledger-form__fields">{children}</div>
    </fieldset>
  );
}

/** A text field bound to one draft field, with its error. */
function Text({
  field,
  label,
  hint,
  numeric,
  ...p
}: FieldsProps & { field: Exclude<DraftField, "registeredStates">; label: string; hint?: string; numeric?: boolean }) {
  return (
    <TextField
      label={label}
      value={p.draft[field]}
      disabled={false}
      hint={hint}
      inputMode={numeric ? "numeric" : undefined}
      problem={p.errors[field]}
      onChange={(v) => p.set(field, v)}
    />
  );
}

function IdentityFields(p: FieldsProps) {
  return (
    <Group legend="Business">
      <Text {...p} field="legalName" label="Legal business name" />
      <Text {...p} field="tradeName" label="Trade name (DBA)" />
      <SelectField
        label="Legal structure"
        value={p.draft.legalStructure}
        options={options(LEGAL_STRUCTURE_LABELS)}
        disabled={false}
        problem={p.errors.legalStructure}
        onChange={(v) => p.set("legalStructure", v)}
      />
      <SelectField
        label="State of formation"
        value={p.draft.formationState}
        options={STATE_OPTIONS}
        disabled={false}
        problem={p.errors.formationState}
        onChange={(v) => p.set("formationState", v)}
      />
      <DateField
        label="Date formed"
        value={p.draft.dateFormed}
        problem={p.errors.dateFormed}
        onChange={(v) => p.set("dateFormed", v)}
      />
    </Group>
  );
}

function TaxFields(p: FieldsProps) {
  return (
    <Group legend="Taxes">
      <SelectField
        label="Tax classification"
        value={p.draft.taxClassification}
        options={options(TAX_CLASSIFICATION_LABELS)}
        disabled={false}
        hint={TAX_HINT}
        problem={p.errors.taxClassification}
        onChange={(v) => p.set("taxClassification", v)}
      />
      <Text {...p} field="ein" label="EIN" hint="9 digits, as NN-NNNNNNN" numeric />
      <Text {...p} field="duns" label="D-U-N-S Number (optional)" hint="9 digits; dashes and spaces are fine" numeric />
      <Text {...p} field="naicsCode" label="Business activity code (NAICS)" hint={NAICS_HINT} numeric />
    </Group>
  );
}

function AddressFields(p: FieldsProps) {
  return (
    <Group legend="Business address">
      <Text {...p} field="addressStreet" label="Street" />
      <Text {...p} field="addressCity" label="City" />
      <SelectField
        label="State"
        value={p.draft.addressState}
        options={STATE_OPTIONS}
        disabled={false}
        problem={p.errors.addressState}
        onChange={(v) => p.set("addressState", v)}
      />
      <Text {...p} field="addressZip" label="ZIP code" numeric />
    </Group>
  );
}

interface StatesFieldProps {
  selected: UsState[];
  problem: string | undefined;
  onChange: (states: UsState[]) => void;
}

/** One native checkbox per state: Tab moves between them, Space toggles. */
function StatesField({ selected, problem, onChange }: StatesFieldProps) {
  const id = useId();
  const toggle = (code: UsState, on: boolean) =>
    onChange(on ? [...selected, code] : selected.filter((s) => s !== code));
  const describedBy = problem ? `${id}-hint ${id}-problem` : `${id}-hint`;
  return (
    <fieldset className="mb-profile-form__group" aria-describedby={describedBy}>
      <legend className="mb-section-title">Registered to do business in</legend>
      <p id={`${id}-hint`} className="mb-field__hint">
        {STATES_HINT}
      </p>
      <div className="mb-profile-form__states">
        {US_STATE_CODES.map((code) => (
          <label key={code} className="mb-profile-form__state">
            <input type="checkbox" checked={selected.includes(code)} onChange={(e) => toggle(code, e.target.checked)} />
            {US_STATE_NAMES[code]}
          </label>
        ))}
      </div>
      {problem ? (
        <p id={`${id}-problem`} className="mb-field__problem">
          {problem}
        </p>
      ) : null}
    </fieldset>
  );
}
