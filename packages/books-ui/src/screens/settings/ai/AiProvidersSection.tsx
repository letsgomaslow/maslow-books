import { type ReactNode, useState } from "react";
import { useAiProviders, useCheckProvider, useRemoveProviderKey, useUpdateAiSettings } from "../../../api/hooks";
import type { AiProviderId, AiProviderListing, AiSettings, AiSettingsPatch, IsoDate } from "../../../api/types";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { screenError } from "../../../components/loadState";
import { useToast } from "../../../components/Toast";
import { useHashTarget } from "../../../components/useHashTarget";
import { addDays } from "../../../format/date";
import { Section } from "../Section";
import { AutoCategorizeSwitch } from "./AutoCategorizeSwitch";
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

/** The Gemini CLI can't be used for anything yet, so it has no row. */
const isSupported = (p: AiProviderListing): boolean => p.descriptor.id !== "gemini-cli";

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

/** The writes a provider row drives (settings, "Check again", key removal) and each row built from them. */
function useProviderRows(onAddKey: (p: AiProviderListing) => void) {
  const update = useUpdateAiSettings();
  const check = useCheckProvider();
  const removeKey = useRemoveProviderKey();
  const busy = update.isPending || removeKey.isPending;
  const rowFor = (p: AiProviderListing, settings: AiSettings) => {
    const id = p.descriptor.id;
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
        onAddKey={() => onAddKey(p)}
        onRemoveKey={() => removeKey.mutate({ providerId: id })}
      />
    );
  };
  const failure = update.error ?? check.error ?? removeKey.error;
  return { update, busy, failure, rowFor };
}

/**
 * Settings → AI providers (app-wide): the subscription CLIs on this Mac, the API-key providers and a local model
 * (Ollama or LM Studio, "On this computer"), each with its
 * status as text (and a failed last run beside it) and an on/off switch; which provider does which task; and the last
 * 30 days' usage, behind "Usage details". Listing checks nothing with a vendor; "Check again" is the owner's explicit
 * request (ruling P17, P5-16). The Gemini CLI isn't supported, so it isn't listed.
 */
export function AiProvidersSection({ today }: { today: IsoDate }) {
  const providers = useAiProviders();
  const toast = useToast();
  const [keyFor, setKeyFor] = useState<AiProviderListing | null>(null);
  const { update, busy, failure: writeFailure, rowFor } = useProviderRows(setKeyFor);
  const data = providers.data && { ...providers.data, providers: providers.data.providers.filter(isSupported) };
  const failure = screenError(providers) ?? writeFailure;
  const row = (p: AiProviderListing) => (data ? rowFor(p, data.settings) : null);
  // Home's AI note links here when the AI needs a sign-in (`/settings#ai-providers`).
  useHashTarget("ai-providers", providers.data !== undefined || providers.error !== null);
  return (
    <Section title="AI providers" id="ai-providers" level={3}>
      <p className="mb-settings__text">{AI_INTRO}</p>
      <AutoCategorizeSwitch />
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
          <ProviderGroup
            title="On this computer"
            providers={data.providers.filter((p) => p.descriptor.kind === "local")}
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
