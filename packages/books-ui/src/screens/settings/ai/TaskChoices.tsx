import { useId } from "react";
import type {
  AiProviderCapabilities,
  AiProviderId,
  AiProviderListing,
  AiSettings,
  AiSettingsPatch,
  AiTask,
} from "../../../api/types";

type Can = (c: AiProviderCapabilities) => boolean;

/**
 * Each task, what a provider must be able to do for it, and (`partly`) a note when it can do only part of it. A PDF
 * read as its text on this computer counts for statements and receipts, so the local model can take every task; with
 * no model for photos it reads PDF receipts only, and says so.
 */
export const TASKS: { task: AiTask; label: string; needs: Can; reason: string; partly?: Can; note?: string }[] = [
  { task: "statement", label: "Reading statements", needs: (c) => c.pdf || c.pdfText, reason: "can't read PDFs" },
  {
    task: "receipt",
    label: "Reading receipts",
    needs: (c) => c.image || c.pdfText,
    reason: "can't read images",
    partly: (c) => !c.image,
    note: "PDF receipts only until you choose a photo model",
  },
  {
    task: "categorySuggestion",
    label: "Suggesting categories",
    needs: (c) => c.structuredJson,
    reason: "can't answer in the expected format",
  },
];

/** A provider's option for one task: its label, with the reason it can't (disabled) or the part it can't do yet. */
function optionText(p: AiProviderListing, t: (typeof TASKS)[number]): { text: string; disabled: boolean } {
  const c = p.descriptor.capabilities;
  const label = p.descriptor.label;
  if (!t.needs(c)) return { text: `${label} — ${t.reason}`, disabled: true };
  return { text: t.partly?.(c) && t.note ? `${label} — ${t.note}` : label, disabled: false };
}

/** The overrides without any that point at `id`. */
export function overridesWithout(overrides: AiSettings["overrides"], id: AiProviderId): AiSettings["overrides"] {
  const kept: AiSettings["overrides"] = {};
  for (const { task } of TASKS) {
    const chosen = overrides[task];
    if (chosen && chosen !== id) kept[task] = chosen;
  }
  return kept;
}

interface ChoiceProps {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  options: { value: string; text: string; disabled?: boolean }[];
}

function Choice({ label, value, disabled, onChange, options }: ChoiceProps) {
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
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.text}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * The default provider and, per task, "Use default" or a provider. Only providers that are on are offered; one that
 * can't do a task is listed but disabled, with the reason.
 */
export function TaskChoices(props: {
  providers: AiProviderListing[];
  settings: AiSettings;
  disabled: boolean;
  onChange: (patch: AiSettingsPatch) => void;
}) {
  const { settings, disabled, onChange } = props;
  const on = props.providers.filter((p) => p.enabled);
  const setOverride = (task: AiTask, value: string) => {
    const next = { ...settings.overrides };
    const chosen = on.find((p) => p.descriptor.id === value);
    if (chosen) next[task] = chosen.descriptor.id;
    else delete next[task];
    onChange({ overrides: next });
  };
  return (
    <div className="mb-ai__tasks">
      <h3 className="mb-section-title">Which provider does what</h3>
      <Choice
        label="Default provider"
        value={settings.defaultProvider ?? ""}
        disabled={disabled}
        onChange={(v) => onChange({ defaultProvider: on.find((p) => p.descriptor.id === v)?.descriptor.id ?? null })}
        options={[
          { value: "", text: "None" },
          ...on.map((p) => ({ value: p.descriptor.id, text: p.descriptor.label })),
        ]}
      />
      {TASKS.map((t) => (
        <Choice
          key={t.task}
          label={t.label}
          value={settings.overrides[t.task] ?? ""}
          disabled={disabled}
          onChange={(v) => setOverride(t.task, v)}
          options={[
            { value: "", text: "Use default" },
            ...on.map((p) => ({ value: p.descriptor.id, ...optionText(p, t) })),
          ]}
        />
      ))}
    </div>
  );
}
