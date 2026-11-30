import { type ReactNode, useId } from "react";
import type { LedgerNode } from "../../api/types";
import { formatCents, toBigCents } from "../../format/money";

/** Helper text and a problem under a field, both tied to the control by `aria-describedby`. */
interface FieldNotes {
  /** Guidance shown under the field (a string, or text with a marked CPA word). */
  hint?: ReactNode;
  /** Why the value can't be used: shown under the field, which is marked invalid. */
  problem?: string | null;
}

/** Ids and attributes that describe a control by its hint and problem. */
function describedBy(id: string, { hint, problem }: FieldNotes) {
  const ids = [hint ? `${id}-hint` : "", problem ? `${id}-problem` : ""].filter(Boolean).join(" ");
  return { "aria-invalid": problem ? true : undefined, "aria-describedby": ids || undefined };
}

function Notes({ id, hint, problem }: FieldNotes & { id: string }) {
  return (
    <>
      {hint ? (
        <p id={`${id}-hint`} className="mb-field__hint">
          {hint}
        </p>
      ) : null}
      {problem ? (
        <p id={`${id}-problem`} className="mb-field__problem">
          {problem}
        </p>
      ) : null}
    </>
  );
}

interface TextFieldProps extends FieldNotes {
  label: string;
  value: string;
  disabled: boolean;
  /** Shown but not editable (a created ledger's code). */
  fixed?: boolean;
  inputMode?: "numeric" | "text";
  placeholder?: string;
  maxLength?: number;
  onChange: (value: string) => void;
}

export function TextField({
  label,
  value,
  disabled,
  fixed,
  inputMode,
  placeholder,
  maxLength,
  onChange,
  ...notes
}: TextFieldProps) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <input
        id={id}
        className="mb-input"
        value={value}
        disabled={disabled}
        readOnly={fixed}
        inputMode={inputMode}
        placeholder={placeholder}
        maxLength={maxLength}
        {...describedBy(id, notes)}
        onChange={(e) => onChange(e.target.value)}
      />
      <Notes id={id} {...notes} />
    </div>
  );
}

interface SelectFieldProps extends FieldNotes {
  label: string;
  value: string;
  /** `[value, label]` pairs. */
  options: [string, string][];
  disabled: boolean;
  onChange: (value: string) => void;
}

export function SelectField({ label, value, options, disabled, onChange, ...notes }: SelectFieldProps) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <select
        id={id}
        className="mb-select"
        value={value}
        disabled={disabled}
        {...describedBy(id, notes)}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      <Notes id={id} {...notes} />
    </div>
  );
}

/** Today's balance, and the imported starting balance when there is one (read-only: its editing is deferred). */
export function LedgerFacts({ ledger }: { ledger: LedgerNode }) {
  const opening = toBigCents(ledger.openingBalanceCents);
  return (
    <dl className="mb-facts">
      <div className="mb-facts__row">
        <dt>Balance today</dt>
        <dd className="mb-num">{formatCents(ledger.balanceCents)}</dd>
      </div>
      {opening === 0n ? null : (
        <div className="mb-facts__row">
          <dt>Starting balance</dt>
          <dd className="mb-num">{formatCents(opening)}</dd>
        </div>
      )}
      {ledger.archived ? (
        <div className="mb-facts__row">
          <dt>Status</dt>
          <dd>Archived</dd>
        </div>
      ) : null}
    </dl>
  );
}
