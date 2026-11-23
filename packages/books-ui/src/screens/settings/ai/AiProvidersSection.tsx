import { type ReactNode, useState } from "react";
import { useAiProviders, useCheckProvider, useRemoveProviderKey, useUpdateAiSettings } from "../../../api/hooks";
import type { AiProviderId, AiProviderListing, AiSettings, AiSettingsPatch, IsoDate } from "../../../api/types";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { useToast } from "../../../components/Toast";
import { addDays } from "../../../format/date";
import { Section } from "../Section";
import { KeyDialog } from "./KeyDialog";
import { ProviderRow } from "./ProviderRow";
import { overridesWithout, TaskChoices } from "./TaskChoices";
import { UsageSummary } from "./UsageSummary";

export const AI_INTRO =
  "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on.";

/**
 * Turning a provider on adds it to `enabled` (the owner's consent to send it files). Turning it off also clears it as
 * the default and from the task overrides, so no choice points at a provider that is off.
 */
export function togglePatch(settings: AiSettings, id: AiProviderId, on: boolean): AiSettingsPatch {
  if (on) return { enabled: [...settings.enabled.filter((x) => x !== id), id] };
  const patch: AiSettingsPatch = { enabled: settings.enabled.filter((x) => x !== id) };
  if (settings.defaultProvider === id) patch.defaultProvider = null;
  if (Object.values(settings.overrides).includes(id)) patch.overrides = overridesWithout(settings.overrides, id);
  return patch;
}

function modelPatch(settings: AiSettings, id: AiProviderId, model: string | null): AiSettingsPatch {
  const models = { ...settings.models };
  if (model === null) delete models[id];
  else models[id] = model;
  return { models };
}

interface GroupProps {
  title: string;
  note?: string;
  providers: AiProviderListing[];
  row: (p: AiProviderListing) => ReactNode;
}

function ProviderGroup({ title, note, providers, row }: GroupProps) {
  if (providers.length === 0) return null;
  return (
    <fieldset className="mb-ai__group">
      <legend className="mb-ai__legend">
        <h3 className="mb-section-title">{title}</h3>
      </legend>
      {note ? <p className="mb-settings__text">{note}</p> : null}
      <div className="mb-ai__providers">{providers.map(row)}</div>
    </fieldset>
  );
}

/**
 * Settings → AI providers (app-wide): the subscription CLIs on this Mac and the API-key providers, each with its
 * status as text and an on/off switch; which provider does which task; and the last 30 days' usage. Listing checks
 * nothing with a vendor; "Check again" is the owner's explicit request (ruling P17).
 */
export function AiProvidersSection({ today }: { today: IsoDate }) {
  const providers = useAiProviders();
  const update = useUpdateAiSettings();
  const check = useCheckProvider();
  const removeKey = useRemoveProviderKey();
  const toast = useToast();
  const [keyFor, setKeyFor] = useState<AiProviderListing | null>(null);
  const data = providers.data;
  const failure = providers.error ?? update.error ?? check.error ?? removeKey.error;
  const busy = update.isPending || removeKey.isPending;
  const row = (p: AiProviderListing) => {
    const id = p.descriptor.id;
    const settings = data?.settings;
    if (!settings) return null;
    return (
      <ProviderRow
        key={id}
        provider={p}
        model={settings.models[id]}
        busy={busy}
        checking={check.isPending && check.variables?.providerId === id}
        onToggle={(on) => update.mutate(togglePatch(settings, id, on))}
        onCheck={() => check.mutate({ providerId: id })}
        onModel={(model) => update.mutate(modelPatch(settings, id, model))}
        onAddKey={() => setKeyFor(p)}
        onRemoveKey={() => removeKey.mutate({ providerId: id })}
      />
    );
  };
  return (
    <Section title="AI providers">
      <p className="mb-settings__text">{AI_INTRO}</p>
      <ErrorAlert message={failure ? `AI providers: ${failure.message}` : null} />
      {data && data.providers.length === 0 ? (
        <p className="mb-muted">No AI providers are available on this computer.</p>
      ) : data ? (
        <>
          <ProviderGroup
            title="On this Mac (your subscription)"
            note="For your personal use on this Mac."
            providers={data.providers.filter((p) => p.descriptor.kind === "cli")}
            row={row}
          />
          <ProviderGroup
            title="API keys"
            providers={data.providers.filter((p) => p.descriptor.kind === "api")}
            row={row}
          />
          <TaskChoices
            providers={data.providers}
            settings={data.settings}
            disabled={busy}
            onChange={(patch) => update.mutate(patch)}
          />
          <UsageSummary providers={data.providers} since={addDays(today, -30)} />
        </>
      ) : providers.isPending ? (
        <p className="mb-report__loading">Loading AI providers…</p>
      ) : null}
      {keyFor ? (
        <KeyDialog
          provider={keyFor}
          onClose={() => setKeyFor(null)}
          onSaved={(masked) => toast.show(`Key saved · ${masked}`, { tone: "success" })}
        />
      ) : null}
    </Section>
  );
}
