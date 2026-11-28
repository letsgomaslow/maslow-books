import { useDataLocation, useRevealDataLocation } from "../../api/hooks";
import type { DataLocationKey } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { useToast } from "../../components/Toast";
import { Section } from "./Section";

const ROWS: { key: DataLocationKey; label: string; what: string }[] = [
  { key: "booksFile", label: "your books", what: "Your books" },
  { key: "receiptsFolder", label: "your receipts", what: "Your receipts and statements" },
];

/**
 * Settings → Your data: where the books file and the receipts folder really are on this Mac, each with "Copy" (the
 * path) and "Show in Finder". The server names the paths; the page only says which of the two to show.
 */
export function YourDataSection() {
  const location = useDataLocation();
  const toast = useToast();
  const reveal = useRevealDataLocation();
  const copy = (path: string) =>
    navigator.clipboard.writeText(path).then(
      () => toast.show("Copied"),
      () => toast.show("Could not copy that. Select the path and copy it by hand.", { tone: "error" }),
    );
  const show = (key: DataLocationKey) =>
    reveal.mutate(key, {
      onError: (e) => toast.show(`Could not show that in Finder: ${e.message}`, { tone: "error" }),
    });
  let body = <p className="mb-report__loading">Looking up where your data is…</p>;
  const load = loadState(location);
  if (load.kind === "failed") {
    body = <ErrorAlert message={`Could not find where your data is: ${load.error.message}`} />;
  } else if (location.data) {
    const paths = location.data;
    body = (
      <dl className="mb-facts mb-settings__facts">
        {ROWS.map(({ key, label, what }) => (
          <div key={key} className="mb-facts__row">
            <dt>{what}</dt>
            <dd>
              <span className="mb-settings__value">
                <code>{paths[key]}</code>
                <Button size="sm" aria-label={`Copy the path to ${label}`} onClick={() => void copy(paths[key])}>
                  Copy
                </Button>
                <Button size="sm" aria-label={`Show ${label} in Finder`} onClick={() => show(key)}>
                  Show in Finder
                </Button>
              </span>
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <Section title="Your data" id="your-data">
      <p className="mb-settings__text">Your books and receipts are kept on this Mac, in these places.</p>
      {body}
    </Section>
  );
}
