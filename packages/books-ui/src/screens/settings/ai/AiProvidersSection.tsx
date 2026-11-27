import { type ReactNode, useState } from "react";
import {
  useAiProviders,
  useCheckProvider,
  useRemoveProviderKey,
  useTestProviderRun,
  useUpdateAiSettings,
} from "../../../api/hooks";
import { useCompany } from "../../../api/provider";
import type { AiProviderId, AiProviderListing, AiSettings, AiSettingsPatch, IsoDate } from "../../../api/types";
import { ErrorAlert } from "../../../components/ErrorAlert";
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
 * The writes a provider row drives (settings, "Check again", "Test a run", key removal) and each row built from them.
 * "Test a run" is recorded against the selected business, so it is offered only for a working one, never the mirror.
 */
function useProviderRows(onAddKey: (p: AiProviderListing) => void) {
  const update = useUpdateAiSettings();
  const check = useCheckProvider();
  const removeKey = useRemoveProviderKey();
  const test = useTestProviderRun();
  const { company, readOnly } = useCompany();
  const busy = update.isPending || removeKey.isPending;
  const testingId = test.variables?.providerId;
  const rowFor = (p: AiProviderListing, settings: AiSettings) => {
    const id = p.descriptor.id;
    return (
      <ProviderRow
        key={id}
        provider={p}
        model={settings.models[id]}
        busy={busy}
        checking={check.isPending && check.variables?.providerId === id}
        canTest={p.enabled && company !== null && !readOnly}
        testing={test.isPending && testingId === id}
        testOutcome={testingId === id ? (test.data ?? null) : null}
        onToggle={(on) => update.mutate(togglePatch(settings, id, on))}
        onCheck={() => check.mutate({ providerId: id })}
        onTest={() => company && test.mutate({ providerId: id, companyId: company.id })}
        onModel={(model) => update.mutate(modelPatch(settings, id, model))}
        onAddKey={() => onAddKey(p)}
        onRemoveKey={() => removeKey.mutate({ providerId: id })}
      />
    );
  };
  const failure = update.error ?? check.error ?? removeKey.error ?? test.error;
  return { update, busy, failure, rowFor };
}

/**
 * Settings → AI providers (app-wide): the subscription CLIs on this Mac and the API-key providers, each with its
 * status as text (and a failed last run beside it) and an on/off switch; which provider does which task; and the last
 * 30 days' usage. Listing checks nothing with a vendor; "Check again" and "Test a run" are the owner's explicit
 * requests (ruling P17, P5-16).
 */
export function AiProvidersSection({ today }: { today: IsoDate }) {
  const providers = useAiProviders();
  const toast = useToast();
  const [keyFor, setKeyFor] = useState<AiProviderListing | null>(null);
  const { update, busy, failure: writeFailure, rowFor } = useProviderRows(setKeyFor);
  const data = providers.data;
  const failure = providers.error ?? writeFailure;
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
