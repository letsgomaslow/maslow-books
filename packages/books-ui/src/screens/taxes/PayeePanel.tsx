import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useRevealTin, useSavePayee } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Payee } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { SidePanel } from "../../components/SidePanel";
import { useToast } from "../../components/Toast";
import { SelectField, TextField } from "../chart/fields";
import { US_STATE_NAMES } from "../settings/businessProfile";
import { MaskedTin } from "./MaskedTin";
import {
  draftOf,
  ENTITY_TYPE_LABELS,
  inputOf,
  type PayeeDraft,
  type PayeeDraftField,
  type PayeeFieldErrors,
  serverFieldErrors,
} from "./payeeDraft";

const options = (labels: Record<string, string>): [string, string][] => [["", "Not set"], ...Object.entries(labels)];
const ENTITY_OPTIONS = options(ENTITY_TYPE_LABELS);
const TIN_TYPE_OPTIONS = options({ ssn: "SSN", ein: "EIN" });
const STATE_OPTIONS = options(US_STATE_NAMES);

interface FieldsProps {
  draft: PayeeDraft;
  errors: PayeeFieldErrors;
  disabled: boolean;
  set: <K extends PayeeDraftField>(field: K, value: PayeeDraft[K]) => void;
}

/** Saves the draft; a field refusal (INVALID_TIN included) lands beside its field, anything else above the buttons. */
function useSave(payee: Payee, onDone: () => void) {
  const save = useSavePayee();
  const toast = useToast();
  const [errors, setErrors] = useState<PayeeFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const run = (draft: PayeeDraft) => {
    setError(null);
    save.mutate(
      { id: payee.id, input: inputOf(draft) },
      {
        onSuccess: (saved) => {
          toast.show(`${saved.name} saved`, { tone: "success" });
          onDone();
        },
        onError: (e) => {
          const fields = serverFieldErrors(e);
          if (fields) setErrors(fields);
          else setError(e.message);
        },
        // The variables hold a typed TIN: drop them, saved or not (the error states keep what the panel shows).
        onSettled: () => save.reset(),
      },
    );
  };
  const clear = (field: PayeeDraftField) => setErrors(({ [field]: _, ...rest }) => rest);
  return { run, errors, clear, error, pending: save.isPending };
}

/**
 * A payee's 1099 details in a side panel: the W-9 fields, a TIN typed into a masked field (blank keeps the one on
 * file; "Show TIN" reveals it here only), and the payee keys whose payments count. Focus is trapped, Esc closes and
 * focus returns to the row's name. Unmounted on close, so a revealed TIN goes with it.
 */
export function PayeePanel({ payee, onClose }: { payee: Payee; onClose: () => void }) {
  const [draft, setDraft] = useState(() => draftOf(payee));
  const saver = useSave(payee, onClose);
  const reveal = useRevealTin();
  const { readOnly } = useCompany();
  const disabled = readOnly || saver.pending;
  const set = <K extends PayeeDraftField>(field: K, value: PayeeDraft[K]) => {
    setDraft((d) => ({ ...d, [field]: value }));
    saver.clear(field);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!disabled) saver.run(draft);
  };
  const props = { draft, errors: saver.errors, disabled, set };
  return (
    <SidePanel open onClose={onClose} title={payee.name} subtitle="1099 details">
      <form className="mb-ledger-form mb-payee-form" onSubmit={onSubmit} noValidate>
        <IdentityFields {...props} />
        <TinFields {...props} masked={payee.tinMasked} reveal={() => reveal(payee.id)} />
        <AddressFields {...props} />
        <AliasList keys={draft.aliasKeys} disabled={disabled} onChange={(keys) => set("aliasKeys", keys)} />
        <ErrorAlert message={saver.error ?? saver.errors.aliasKeys} />
        <div className="mb-form-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={disabled}>
            {saver.pending ? "Saving…" : "Save payee"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="mb-profile-form__group">
      <legend className="mb-section-title">{legend}</legend>
      <div className="mb-ledger-form__fields">{children}</div>
    </fieldset>
  );
}

function Check({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="mb-settings__check">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

function IdentityFields({ draft, errors, disabled, set }: FieldsProps) {
  return (
    <Group legend="Payee">
      <TextField
        label="Name"
        value={draft.name}
        disabled={disabled}
        problem={errors.name}
        onChange={(v) => set("name", v)}
      />
      <Check label="1099 contractor" checked={draft.is1099} disabled={disabled} onChange={(v) => set("is1099", v)} />
      <SelectField
        label="Entity type"
        value={draft.entityType}
        options={ENTITY_OPTIONS}
        disabled={disabled}
        problem={errors.entityType}
        hint="As the payee's W-9 says. Corporations get no 1099-NEC unless you paid them for legal services."
        onChange={(v) => set("entityType", v)}
      />
      <Check
        label="Payments are for legal services (attorneys' fees)"
        checked={draft.legalServices}
        disabled={disabled}
        onChange={(v) => set("legalServices", v)}
      />
    </Group>
  );
}

function TinFields({
  draft,
  errors,
  disabled,
  set,
  masked,
  reveal,
}: FieldsProps & { masked: string | null; reveal: () => Promise<{ tin: string }> }) {
  const id = useId();
  const hint = masked ? `Leave blank to keep ${masked}` : "From the payee's W-9: 9 digits.";
  const problemId = errors.tin ? `${id}-problem` : "";
  return (
    <Group legend="Tax ID and W-9 (the form with a contractor's tax ID)">
      <SelectField
        label="Tax ID type"
        value={draft.tinType}
        options={TIN_TYPE_OPTIONS}
        disabled={disabled}
        problem={errors.tinType}
        onChange={(v) => set("tinType", v)}
      />
      <div className="mb-field">
        <label htmlFor={id} className="mb-field__label">
          Tax ID
        </label>
        <input
          id={id}
          className="mb-input mb-input--secret"
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          value={draft.tin}
          disabled={disabled}
          aria-invalid={errors.tin ? true : undefined}
          aria-describedby={`${id}-hint ${problemId}`.trim()}
          onChange={(e) => set("tin", e.target.value)}
        />
        <p id={`${id}-hint`} className="mb-field__hint">
          {hint}
        </p>
        {errors.tin ? (
          <p id={problemId} className="mb-field__problem">
            {errors.tin}
          </p>
        ) : null}
        <MaskedTin masked={masked} reveal={reveal} />
      </div>
      <DateField
        label="W-9 received"
        value={draft.w9ReceivedOn}
        disabled={disabled}
        problem={errors.w9ReceivedOn}
        onChange={(v) => set("w9ReceivedOn", v)}
      />
    </Group>
  );
}

function AddressFields({ draft, errors, disabled, set }: FieldsProps) {
  const text = (field: "addressStreet" | "addressCity" | "addressZip" | "email", label: string) => (
    <TextField
      label={label}
      value={draft[field]}
      disabled={disabled}
      problem={errors[field]}
      onChange={(v) => set(field, v)}
    />
  );
  return (
    <Group legend="Address">
      {text("addressStreet", "Street")}
      {text("addressCity", "City")}
      <SelectField
        label="State"
        value={draft.addressState}
        options={STATE_OPTIONS}
        disabled={disabled}
        problem={errors.addressState}
        onChange={(v) => set("addressState", v)}
      />
      {text("addressZip", "ZIP")}
      {text("email", "Email")}
    </Group>
  );
}

/** The payee keys whose payments are this payee's: remove one, or add another (as the bank writes it). */
function AliasList({
  keys,
  disabled,
  onChange,
}: {
  keys: string[];
  disabled: boolean;
  onChange: (keys: string[]) => void;
}) {
  return (
    <Group legend="Payee keys">
      <ul className="mb-payee-keys" aria-label="Payee keys">
        {keys.map((k) => (
          <li key={k}>
            <span>{k}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              aria-label={`Remove payee key ${k}`}
              onClick={() => onChange(keys.filter((x) => x !== k))}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <AddKey
        disabled={disabled}
        onAdd={(key) => {
          if (!keys.includes(key)) onChange([...keys, key]);
        }}
      />
    </Group>
  );
}

/** "Add a payee key": the Add key button, or Enter, adds it (upper-cased); Enter never submits the payee form. */
function AddKey({ disabled, onAdd }: { disabled: boolean; onAdd: (key: string) => void }) {
  const id = useId();
  const [adding, setAdding] = useState("");
  const add = () => {
    const key = adding.trim().toUpperCase();
    if (key !== "") onAdd(key);
    setAdding("");
  };
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Add a payee key
      </label>
      <input
        id={id}
        className="mb-input"
        value={adding}
        disabled={disabled}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          // Submitting the whole form here would save the payee and drop the typed key.
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          add();
        }}
      />
      <Button size="sm" disabled={disabled || adding.trim() === ""} onClick={add}>
        Add key
      </Button>
    </div>
  );
}
