import { useId } from "react";

interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  className?: string;
  disabled?: boolean;
  /** Why the value can't be used: shown under the field, which is marked invalid and described by it. */
  problem?: string | null;
  /** Guidance shown under the field and tied to it by `aria-describedby`. */
  hint?: string;
}

/** A labelled native date picker. */
export function DateField({ label, value, onChange, min, max, className, disabled, problem, hint }: DateFieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : "", problem ? `${id}-problem` : ""].filter(Boolean).join(" ");
  return (
    <div className={`mb-field ${className ?? ""}`.trim()}>
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <input
        id={id}
        className="mb-input"
        type="date"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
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
    </div>
  );
}
