import { useId } from "react";
import type {
  AiProviderCapabilities,
  AiProviderId,
  AiProviderListing,
  AiSettings,
  AiSettingsPatch,
  AiTask,
} from "../../../api/types";

/** Each task, and what a provider must be able to do for it. */
export const TASKS: { task: AiTask; label: string; needs: keyof AiProviderCapabilities; reason: string }[] = [
  { task: "statement", label: "Reading statements", needs: "pdf", reason: "can't read PDFs" },
  { task: "receipt", label: "Reading receipts", needs: "image", reason: "can't read images" },
  {
    task: "categorySuggestion",
    label: "Suggesting categories",
    needs: "structuredJson",
    reason: "can't answer in the expected format",
  },
];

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
      {TASKS.map(({ task, label, needs, reason }) => (
        <Choice
          key={task}
          label={label}
          value={settings.overrides[task] ?? ""}
          disabled={disabled}
          onChange={(v) => setOverride(task, v)}
          options={[
            { value: "", text: "Use default" },
            ...on.map((p) => {
              const can = p.descriptor.capabilities[needs];
              return {
                value: p.descriptor.id,
                text: can ? p.descriptor.label : `${p.descriptor.label} — ${reason}`,
                disabled: !can,
              };
            }),
          ]}
        />
      ))}
    </div>
  );
}
