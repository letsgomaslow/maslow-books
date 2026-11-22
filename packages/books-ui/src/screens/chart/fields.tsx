import { useId } from "react";
import type { LedgerNode } from "../../api/types";
import { formatCents, toBigCents } from "../../format/money";

interface TextFieldProps {
  label: string;
  value: string;
  disabled: boolean;
  /** Shown but not editable (a created ledger's code). */
  fixed?: boolean;
  onChange: (value: string) => void;
}

export function TextField({ label, value, disabled, fixed, onChange }: TextFieldProps) {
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
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

interface SelectFieldProps {
  label: string;
  value: string;
  /** `[value, label]` pairs. */
  options: [string, string][];
  disabled: boolean;
  onChange: (value: string) => void;
}

export function SelectField({ label, value, options, disabled, onChange }: SelectFieldProps) {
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
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Today's balance, and the imported opening balance when there is one (read-only: its editing is deferred). */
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
          <dt>Opening balance</dt>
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
