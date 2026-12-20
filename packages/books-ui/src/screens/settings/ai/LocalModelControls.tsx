import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useLocalModelSettings, useUpdateLocalModelSettings } from "../../../api/hooks";
import type { AiProviderListing, LocalModelPatch, LocalModelSettingsBody } from "../../../api/types";
import { Button } from "../../../components/Button";
import { ErrorAlert } from "../../../components/ErrorAlert";

/** What the owner should know about a model on this computer, in this order (local-model plan Task 8). */
export const LOCAL_HELP = [
  "Runs on this Mac with Ollama or LM Studio. Files stay on this computer.",
  "For text, try llama3.1 or qwen2.5. For receipt photos, try qwen2.5vl or gemma3.",
  "This can take a few minutes on a local model.",
  "If a long statement comes back short, raise the model's context length in Ollama or LM Studio.",
  "Scanned PDFs need another provider.",
] as const;

type Save = (patch: LocalModelPatch) => void;

/** "Use Ollama", "Use LM Studio" and a typed address. Saving only stores it: nothing is contacted until Check again. */
function LocalAddress({ settings, busy, onSave }: { settings: LocalModelSettingsBody; busy: boolean; onSave: Save }) {
  const id = useId();
  const [address, setAddress] = useState(settings.address);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = address.trim();
    if (typed !== "") onSave({ address: typed });
  };
  return (
    <>
      <div className="mb-settings__actions">
        <Button
          size="sm"
          disabled={busy}
          aria-pressed={settings.preset === "ollama"}
          onClick={() => onSave({ preset: "ollama" })}
        >
          Use Ollama
        </Button>
        <Button
          size="sm"
          disabled={busy}
          aria-pressed={settings.preset === "lmStudio"}
          onClick={() => onSave({ preset: "lmStudio" })}
        >
          Use LM Studio
        </Button>
      </div>
      <form className="mb-field" onSubmit={submit}>
        <label htmlFor={id} className="mb-field__label">
          Address
        </label>
        <input
          id={id}
          className="mb-input"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <p className="mb-field__hint">On this computer only: localhost, 127.0.0.1 or [::1].</p>
        <Button size="sm" type="submit" disabled={busy || address.trim() === ""}>
          Save address
        </Button>
      </form>
    </>
  );
}

interface ModelChoiceProps {
  label: string;
  empty: string;
  value: string | null;
  models: string[];
  busy: boolean;
  onChange: (model: string | null) => void;
}

function ModelChoice({ label, empty, value, models, busy, onChange }: ModelChoiceProps) {
  const id = useId();
  // A saved model the server no longer lists stays visible, so the select never shows a choice that isn't saved.
  const options = value !== null && !models.includes(value) ? [value, ...models] : models;
  return (
    <div className="mb-field mb-ai__model">
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <select
        id={id}
        className="mb-select"
        value={value ?? ""}
        disabled={busy}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
      >
        <option value="">{empty}</option>
        {options.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The two models, chosen from the list "Check again" read from the app; before a check, what is saved. */
function LocalModels(props: {
  models: string[] | null;
  settings: LocalModelSettingsBody;
  busy: boolean;
  onSave: Save;
}) {
  const { models, settings, busy, onSave } = props;
  const saved = `Model for text: ${settings.textModel ?? "none yet"} · Model for receipt photos: ${settings.photoModel ?? "none"}.`;
  if (models === null) {
    return <p className="mb-settings__text">{saved} Check again to list the models on this computer.</p>;
  }
  if (models.length === 0) {
    return (
      <p className="mb-settings__text">
        {saved} No models on this computer yet. Download one in Ollama or LM Studio (for example llama3.1), then Check
        again.
      </p>
    );
  }
  return (
    <>
      <ModelChoice
        label="Model for text"
        empty="Choose a model"
        value={settings.textModel}
        models={models}
        busy={busy}
        onChange={(textModel) => onSave({ textModel })}
      />
      <ModelChoice
        label="Model for receipt photos (optional)"
        empty="None"
        value={settings.photoModel}
        models={models}
        busy={busy}
        onChange={(photoModel) => onSave({ photoModel })}
      />
    </>
  );
}

/**
 * The local model's own controls (Ollama or LM Studio on this computer): the presets, the address, the models and the
 * optional key (`keys`, drawn by the row). Its settings are read only here, so a page with no local provider never
 * asks for them. A 422 (an address off this computer) shows its reason in the row.
 */
export function LocalModelControls({ provider, keys }: { provider: AiProviderListing; keys: ReactNode }) {
  const settings = useLocalModelSettings();
  const update = useUpdateLocalModelSettings();
  const data = settings.data;
  const failure = update.error ?? settings.error;
  const save: Save = (patch) => update.mutate(patch);
  return (
    <>
      {data ? (
        <>
          <LocalAddress key={data.address} settings={data} busy={update.isPending} onSave={save} />
          <LocalModels models={provider.descriptor.models} settings={data} busy={update.isPending} onSave={save} />
        </>
      ) : null}
      {keys}
      <ErrorAlert message={failure ? failure.message : null} />
      {LOCAL_HELP.map((line) => (
        <p key={line} className="mb-settings__text">
          {line}
        </p>
      ))}
    </>
  );
}
