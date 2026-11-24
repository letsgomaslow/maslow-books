import { useId } from "react";
import type { AiProviderListing, AiProviderState, AiTestRun } from "../../../api/types";
import { Button } from "../../../components/Button";
import { lastRunNote, testRunText } from "./lastRun";

const STATE_TEXT: Record<AiProviderState, string> = {
  connected: "Connected",
  installedNotSignedIn: "Installed — not signed in",
  notInstalled: "Not installed",
  keyMissing: "Key needed",
  keyInvalid: "Key rejected",
  unsupported: "Detected — not supported yet",
};

/** States told without contacting anyone are guesses until "Check again" confirms them (ruling E-4). */
const NEEDS_CHECK = new Set<AiProviderState>(["connected", "installedNotSignedIn"]);

/** The provider's status in words; "Not checked yet" while a sign-in or key hasn't been confirmed. */
export function statusText(p: AiProviderListing): string {
  return !p.checked && NEEDS_CHECK.has(p.status.state) ? "Not checked yet" : STATE_TEXT[p.status.state];
}

const CAPABILITIES = [
  ["pdf", "Reads PDFs"],
  ["image", "Reads images"],
  ["reportsUsage", "Reports usage"],
] as const;

export function capabilityText(p: AiProviderListing): string {
  const can = CAPABILITIES.filter(([key]) => p.descriptor.capabilities[key]).map(([, text]) => text);
  return can.length > 0 ? can.join(" · ") : "Can't read files yet";
}

/** The vendor's API, e.g. "Anthropic API": what a key is for. */
export const apiName = (p: AiProviderListing): string => `${p.descriptor.vendor} API`;

export const maskedKey = (last4: string): string => `••••${last4}`;

export interface ProviderRowProps {
  provider: AiProviderListing;
  /** The model chosen for this provider (API providers), if not its default. */
  model: string | undefined;
  busy: boolean;
  checking: boolean;
  /** "Test a run" can be asked for: the provider is on and a working business is selected (never the mirror). */
  canTest: boolean;
  testing: boolean;
  /** The outcome of this provider's latest "Test a run" on this screen, if any. */
  testOutcome: AiTestRun | null;
  onToggle: (on: boolean) => void;
  onCheck: () => void;
  onTest: () => void;
  onModel: (model: string | null) => void;
  onAddKey: () => void;
  onRemoveKey: () => void;
}

/**
 * One provider: its status (with a failed last run beside it), version and capabilities as text, where files go, the
 * on/off switch (it can be turned on only once it is connected, and off at any time), "Check again", "Test a run"
 * (one tiny request, for a provider that is on), and for API providers its key and model.
 */
export function ProviderRow(props: ProviderRowProps) {
  const { provider: p, busy } = props;
  const headingId = useId();
  const useLabelId = useId();
  const status = statusText(p);
  const hint = p.status.state !== "connected" && status !== "Not checked yet" ? p.descriptor.signInHint : null;
  return (
    <fieldset className="mb-ai__provider">
      <legend className="mb-ai__legend">
        <h4 id={headingId} className="mb-ai__provider-name">
          {p.descriptor.label}
        </h4>
      </legend>
      <div className="mb-ai__provider-head">
        <p className="mb-ai__status">
          <span className="mb-ai__state">
            {status}
            {lastRunNote(p)}
          </span>
          {p.status.version ? <span> · Version {p.status.version}</span> : null}
        </p>
        <label className="mb-switch">
          <input
            type="checkbox"
            role="switch"
            aria-labelledby={`${useLabelId} ${headingId}`}
            aria-checked={p.enabled}
            checked={p.enabled}
            disabled={busy || (!p.enabled && p.status.state !== "connected")}
            onChange={(e) => props.onToggle(e.target.checked)}
          />
          <span id={useLabelId}>Use</span>
        </label>
      </div>
      {hint ? <p className="mb-settings__text">{hint}</p> : null}
      {p.status.problems.map((problem) => (
        <p key={problem} className="mb-settings__text">
          {problem}
        </p>
      ))}
      <p className="mb-settings__text">
        {capabilityText(p)} · {p.descriptor.dataNote}
      </p>
      {p.descriptor.kind === "api" ? <ApiControls {...props} /> : null}
      <RowActions {...props} />
    </fieldset>
  );
}

/** "Check again", "Test a run", and the test run's outcome as text. */
function RowActions(props: ProviderRowProps) {
  return (
    <>
      <div className="mb-settings__actions">
        <Button size="sm" disabled={props.checking} onClick={props.onCheck}>
          {props.checking ? "Checking…" : "Check again"}
        </Button>
        <Button size="sm" disabled={!props.canTest || props.testing} onClick={props.onTest}>
          {props.testing ? "Testing…" : "Test a run"}
        </Button>
      </div>
      <p className="mb-settings__text" role="status">
        {props.testOutcome ? testRunText(props.testOutcome) : null}
      </p>
    </>
  );
}

function ApiControls({ provider: p, model, busy, onModel, onAddKey, onRemoveKey }: ProviderRowProps) {
  const selectId = useId();
  const { models, defaultModel } = p.descriptor;
  return (
    <>
      <div className="mb-settings__value">
        <span>{p.keyLast4 ? `Key ${maskedKey(p.keyLast4)}` : "No key saved"}</span>
        <Button size="sm" onClick={onAddKey}>
          {p.hasKey ? "Replace key" : "Add key"}
        </Button>
        {p.hasKey ? (
          <Button size="sm" disabled={busy} onClick={onRemoveKey}>
            Remove key
          </Button>
        ) : null}
      </div>
      {models && models.length > 0 ? (
        <div className="mb-field mb-ai__model">
          <label htmlFor={selectId} className="mb-field__label">
            Model
          </label>
          <select
            id={selectId}
            className="mb-select"
            value={model ?? ""}
            disabled={busy}
            onChange={(e) => onModel(e.target.value === "" ? null : e.target.value)}
          >
            <option value="">{defaultModel ? `Default (${defaultModel})` : "Default"}</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      ) : defaultModel ? (
        <p className="mb-settings__text">Model: {model ?? defaultModel}</p>
      ) : null}
    </>
  );
}
