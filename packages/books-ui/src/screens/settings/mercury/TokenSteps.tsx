/** Where to get a Mercury API token, in plain words (sources: spec §8). */
export function TokenSteps() {
  return (
    <div className="mb-mercury__steps">
      <ol>
        <li>
          In Mercury, open Settings → API Tokens (<span className="mb-num">app.mercury.com/settings/tokens</span>).
        </li>
        <li>Choose "Create an API Token".</li>
        <li>
          Pick <strong>Read Only</strong> (no IP allowlist needed; Maslow Books never moves money or changes anything in
          Mercury).
        </li>
        <li>
          Copy the token (it starts with <code>secret-token:</code>).
        </li>
        <li>Paste it here.</li>
      </ol>
      <p className="mb-settings__text">
        Mercury deletes a token that goes unused for 45 days. Maslow Books syncs every day while it's open, which keeps
        the token in use.
      </p>
    </div>
  );
}
