import { type FormEvent, useState } from "react";
import { ApiError } from "../../api/client";
import { useTaxMoneySettings, useUpdateTaxMoneySettings } from "../../api/hooks";
import type { TaxMoneySettings } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { useToast } from "../../components/Toast";
import { accountantWords } from "../../format/accountant";
import { TextField } from "../chart/fields";
import { Section } from "./Section";

const NAME_LABEL = "Name (optional)";
const NAME_HELP = "Name only. The app never contacts your accountant; you send the package yourself.";
const MAX_NAME = 60;

/** A 400 on the name lands beside the field; anything else goes above the buttons. */
function refusal(e: Error): { field: string | null; message: string | null } {
  const issues =
    e instanceof ApiError && e.code === "VALIDATION_ERROR"
      ? ((e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [])
      : [];
  const issue = issues.find((i) => i.path === "accountantName");
  return issue ? { field: issue.message, message: null } : { field: null, message: e.message };
}

/** What the app will say, so the owner sees the name in use before and after saving. */
function Preview({ name }: { name: string }) {
  const w = accountantWords(name);
  return (
    <p className="mb-settings__text mb-settings__preview" data-testid="accountant-preview">
      {`The app will say "${w.whose} estimate" and "a question for ${w.who}".`}
    </p>
  );
}

function NameForm({ settings, readOnly }: { settings: TaxMoneySettings; readOnly: boolean }) {
  const saved = settings.accountantName ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [server, setServer] = useState<{ field: string | null; message: string | null }>({
    field: null,
    message: null,
  });
  const update = useUpdateTaxMoneySettings();
  const toast = useToast();
  const value = draft ?? saved;
  const changed = value.trim() !== saved.trim();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || !changed || update.isPending) return;
    update.mutate(
      { taxYear: settings.taxYear, accountantName: value.trim() || null },
      {
        onSuccess: () => {
          setDraft(null);
          toast.show("Your accountant's name saved", { tone: "success" });
        },
        onError: (err) => setServer(refusal(err)),
      },
    );
  };
  return (
    <form className="mb-ledger-form" onSubmit={onSubmit} noValidate>
      <TextField
        label={NAME_LABEL}
        value={value}
        disabled={readOnly}
        placeholder="For example, Priya"
        maxLength={MAX_NAME}
        hint={NAME_HELP}
        problem={server.field}
        onChange={(v) => {
          setDraft(v);
          setServer({ field: null, message: null });
        }}
      />
      <Preview name={value} />
      <ErrorAlert message={server.message} />
      {readOnly ? (
        <p className="mb-settings__text">This is a read-only copy, so your accountant's name can't be changed here.</p>
      ) : null}
      <div className="mb-settings__actions">
        <Button type="submit" variant="primary" disabled={readOnly || !changed || update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

/** Settings › Your accountant: the one name the app uses in its sentences about them. The mirror only views it. */
export function AccountantSection({ readOnly }: { readOnly: boolean }) {
  const settings = useTaxMoneySettings(undefined);
  const failure = useLoadFailure([settings]);
  let body = <p className="mb-report__loading">Loading your accountant…</p>;
  if (failure) body = <LoadFailureAlert what="Could not load your accountant" failure={failure} />;
  else if (settings.data) body = <NameForm settings={settings.data} readOnly={readOnly} />;
  return (
    <Section title="Your accountant" id="your-accountant">
      {body}
    </Section>
  );
}
