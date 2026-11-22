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
}

/** A labelled native date picker. */
export function DateField({ label, value, onChange, min, max, className, disabled, problem }: DateFieldProps) {
  const id = useId();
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
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {problem ? (
        <p id={`${id}-problem`} className="mb-field__problem">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
