import { useId } from "react";
import type { AiProviderListing, AiProviderState } from "../../../api/types";
import { Button } from "../../../components/Button";
import { LocalModelControls } from "./LocalModelControls";
import { lastRunNote } from "./lastRun";

const STATE_TEXT: Record<AiProviderState, string> = {
  connected: "Connected",
  installedNotSignedIn: "Installed — not signed in",
  notInstalled: "Not installed",
  keyMissing: "Key needed",
  keyInvalid: "Key rejected",
  serverNotRunning: "Not running",
  unsupported: "Detected — not supported yet",
};

/** States told without contacting anyone are guesses until "Check again" confirms them (ruling E-4). */
const NEEDS_CHECK = new Set<AiProviderState>(["connected", "installedNotSignedIn"]);

/** The provider's status in words; "Not checked yet" while a sign-in or key hasn't been confirmed. */
export function statusText(p: AiProviderListing): string {
  return !p.checked && NEEDS_CHECK.has(p.status.state) ? "Not checked yet" : STATE_TEXT[p.status.state];
}

/** What a provider can do, in words. A PDF read as its text on this computer (the local model) says so. */
export function capabilityText(p: AiProviderListing): string {
  const c = p.descriptor.capabilities;
  const can = [
    c.pdf ? "Reads PDFs" : c.pdfText ? "Reads PDFs (their text)" : null,
    c.image ? "Reads images" : null,
    c.reportsUsage ? "Reports usage" : null,
  ].filter((text) => text !== null);
  return can.length > 0 ? can.join(" · ") : "Can't read files yet";
}

/** The vendor's API, e.g. "Anthropic API": what a key is for. */
export const apiName = (p: AiProviderListing): string => `${p.descriptor.vendor} API`;

/** The local model can't be turned on before a model for text is chosen: it would have nothing to run on. */
function canTurnOn(p: AiProviderListing): boolean {
  if (p.status.state !== "connected") return false;
  return p.descriptor.kind !== "local" || p.descriptor.defaultModel !== null;
}

export const maskedKey = (last4: string): string => `••••${last4}`;

export interface ProviderRowProps {
  provider: AiProviderListing;
  /** The model chosen for this provider (API providers), if not its default. */
  model: string | undefined;
  busy: boolean;
  checking: boolean;
  onToggle: (on: boolean) => void;
  onCheck: () => void;
  onModel: (model: string | null) => void;
  onAddKey: () => void;
  onRemoveKey: () => void;
}

/**
 * One provider: its status (with a failed last run beside it), version and capabilities as text, where files go, the
 * on/off switch (it can be turned on only once it is connected, and the local model once it has a model for text; off
 * at any time), "Check again", for API providers its key and model, and for the local model its address, models and
 * optional key.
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
            disabled={busy || (!p.enabled && !canTurnOn(p))}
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
      {p.descriptor.kind === "local" ? (
        <LocalModelControls provider={p} keys={<KeyControls {...props} addLabel="Add key (optional)" />} />
      ) : null}
      <RowActions {...props} />
    </fieldset>
  );
}

/** The saved key's last 4, and Add (or Replace) and Remove. */
function KeyControls({ provider: p, busy, onAddKey, onRemoveKey, addLabel }: ProviderRowProps & { addLabel: string }) {
  return (
    <div className="mb-settings__value">
      <span>{p.keyLast4 ? `Key ${maskedKey(p.keyLast4)}` : "No key saved"}</span>
      <Button size="sm" onClick={onAddKey}>
        {p.hasKey ? "Replace key" : addLabel}
      </Button>
      {p.hasKey ? (
        <Button size="sm" disabled={busy} onClick={onRemoveKey}>
          Remove key
        </Button>
      ) : null}
    </div>
  );
}

/** "Check again": asks the vendor whether the sign-in or key still works. */
function RowActions(props: ProviderRowProps) {
  return (
    <div className="mb-settings__actions">
      <Button size="sm" disabled={props.checking} onClick={props.onCheck}>
        {props.checking ? "Checking…" : "Check again"}
      </Button>
    </div>
  );
}

function ApiControls(props: ProviderRowProps) {
  const { provider: p, model, busy, onModel } = props;
  const selectId = useId();
  const { models, defaultModel } = p.descriptor;
  return (
    <>
      <KeyControls {...props} addLabel="Add key" />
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
