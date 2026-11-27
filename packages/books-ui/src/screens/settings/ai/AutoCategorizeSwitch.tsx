import { useAiSettings, useUpdateAiSettings } from "../../../api/hooks";
import { ErrorAlert } from "../../../components/ErrorAlert";

/**
 * "Categorize new transactions with AI" (on by default, spec §5.2): whether Sync's categorize step asks AI for the
 * rows "Same as last time" can't fill. One setting, shown in Settings → Mercury and in Settings → AI. While a change
 * saves the switch shows the new state and waits (`aria-disabled`).
 */
export function AutoCategorizeSwitch() {
  const settings = useAiSettings();
  const update = useUpdateAiSettings();
  const saved = settings.data?.autoCategorize;
  if (saved === undefined) return null;
  const on = update.isPending ? (update.variables.autoCategorize ?? saved) : saved;
  return (
    <div className="mb-settings__switch">
      <label className="mb-switch">
        <input
          type="checkbox"
          role="switch"
          aria-checked={on}
          checked={on}
          aria-disabled={update.isPending || undefined}
          onChange={(e) => {
            if (!update.isPending) update.mutate({ autoCategorize: e.target.checked });
          }}
        />
        <span>Categorize new transactions with AI</span>
      </label>
      <ErrorAlert message={update.error ? `Could not save the AI setting: ${update.error.message}` : null} />
    </div>
  );
}
