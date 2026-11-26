import { type FormEvent, useState } from "react";
import { useUpdateSourceAccount } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { SourceAccount, SourceAccountUpdateInput } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { formatDate, isIsoDate } from "../../format/date";
import { formatCents, parseDecimalCents } from "../../format/money";
import { TextField } from "../chart/fields";
import { type AccountFields, accountType, problemsOf } from "./AccountForm";

interface Draft extends AccountFields {
  institution: string;
}

const draftOf = (a: SourceAccount): Draft => ({
  name: a.name,
  institution: a.institution ?? "",
  last4: a.last4 ?? "",
  openingAmount: a.startingBalance ? formatCents(a.startingBalance.amountCents) : "",
  openingDate: a.startingBalance?.date ?? "",
});

/** The request body: only what changed. Clearing both starting-balance fields sends null. */
function changesOf(a: SourceAccount, d: Draft, balanceEditable: boolean): SourceAccountUpdateInput {
  const input: SourceAccountUpdateInput = {};
  const name = d.name.trim();
  if (name !== a.name) input.name = name;
  const institution = d.institution.trim();
  if (institution !== (a.institution ?? "")) input.institution = institution || null;
  const last4 = d.last4.trim();
  if (last4 !== (a.last4 ?? "")) input.last4 = last4 || null;
  if (!balanceEditable) return input;
  const before = draftOf(a);
  if (d.openingAmount.trim() === before.openingAmount && d.openingDate === before.openingDate) return input;
  const cents = parseDecimalCents(d.openingAmount);
  if (cents !== null && isIsoDate(d.openingDate)) {
    input.openingBalance = { date: d.openingDate, amountCents: cents.toString() };
  } else if (d.openingAmount.trim() === "" && d.openingDate === "") input.openingBalance = null;
  return input;
}

/** Why the starting balance can't change here, or null when it can. */
function lockedReason(a: SourceAccount, closeDate: string | null): string | null {
  const sb = a.startingBalance;
  if (!sb) return null;
  if (sb.shared) return "Set together with other accounts' starting balances, so it can't change here.";
  if (closeDate !== null && sb.date <= closeDate) {
    return `The books are closed through ${formatDate(closeDate, "long")}, so this starting balance can't change here.`;
  }
  return null;
}

function ReadOnlyBalance({ account, reason }: { account: SourceAccount; reason: string }) {
  const sb = account.startingBalance;
  return (
    <div className="mb-field">
      <span className="mb-field__label">Starting balance</span>
      <span>{sb ? `${formatCents(sb.amountCents)} on ${formatDate(sb.date, "long")}` : ""}</span>
      <p className="mb-field__hint">{reason}</p>
    </div>
  );
}

/** Edit an account: name, institution, last 4, starting balance (while open) and archive. The type is shown only. */
export function EditAccountForm({ account, onDone }: { account: SourceAccount; onDone: () => void }) {
  const closeDate = useCompany().company?.closeDate ?? null;
  const reason = lockedReason(account, closeDate);
  const [draft, setDraft] = useState<Draft>(() => draftOf(account));
  const [tried, setTried] = useState(false);
  const update = useUpdateSourceAccount();
  const toast = useToast();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  // While a save or archive is in flight, both are `aria-disabled` (still focusable) and a press does nothing.
  const busy = update.isPending || undefined;
  const problems = tried ? problemsOf(reason ? { ...draft, openingAmount: "", openingDate: "" } : draft) : {};
  const send = async (input: SourceAccountUpdateInput, message: string | null) => {
    if (update.isPending) return;
    const saved = await update.mutateAsync({ id: account.id, input }).catch(() => null);
    if (!saved) return;
    if (message) toast.show(message, { tone: "success" });
    onDone();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (update.isPending) return;
    setTried(true);
    if (Object.keys(problemsOf(reason ? { ...draft, openingAmount: "", openingDate: "" } : draft)).length > 0) return;
    const input = changesOf(account, draft, reason === null);
    if (Object.keys(input).length === 0) return onDone();
    await send(input, `Saved ${draft.name.trim()}.`);
  };
  return (
    <form className="mb-accounts__form" onSubmit={(e) => void submit(e)}>
      <div className="mb-field">
        <span className="mb-field__label">Account type</span>
        <span>{accountType(account)}</span>
      </div>
      <TextField
        label="Account name"
        value={draft.name}
        disabled={false}
        problem={problems.name}
        onChange={(name) => set({ name })}
      />
      <TextField
        label="Institution"
        value={draft.institution}
        disabled={false}
        onChange={(institution) => set({ institution })}
      />
      <TextField
        label="Last 4 digits"
        value={draft.last4}
        disabled={false}
        inputMode="numeric"
        problem={problems.last4}
        onChange={(last4) => set({ last4 })}
      />
      {reason ? (
        <ReadOnlyBalance account={account} reason={reason} />
      ) : (
        <>
          <TextField
            label="Starting balance"
            value={draft.openingAmount}
            disabled={false}
            problem={problems.openingAmount}
            onChange={(openingAmount) => set({ openingAmount })}
          />
          <DateField
            label="Starting balance date"
            value={draft.openingDate}
            problem={problems.openingDate}
            onChange={(openingDate) => set({ openingDate })}
          />
        </>
      )}
      <ErrorAlert message={update.error ? `Could not save the account: ${update.error.message}` : null} />
      <div className="mb-settings__actions">
        <Button aria-disabled={busy} onClick={() => void send({ archived: !account.archived }, null)}>
          {account.archived ? "Unarchive account" : "Archive account"}
        </Button>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={busy}>
          {update.isPending ? "Saving…" : "Save account"}
        </Button>
      </div>
    </form>
  );
}
