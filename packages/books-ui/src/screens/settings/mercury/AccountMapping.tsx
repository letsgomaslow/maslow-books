import {
  useDetectMercurySign,
  useMercuryAccounts,
  useRefreshMercuryAccounts,
  useSetMercuryMapping,
  useSourceAccounts,
} from "../../../api/hooks";
import type { MercuryAccount, MercuryMappingChoice, SourceAccount, SourceAccountKind } from "../../../api/types";
import { Button } from "../../../components/Button";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { useHashTarget } from "../../../components/useHashTarget";

const IGNORE = "ignore";
const CREATE: Record<MercuryAccount["source"], [SourceAccountKind, string][]> = {
  accounts: [
    ["checking", "Create new checking account"],
    ["savings", "Create new savings account"],
  ],
  credit: [["creditCard", "Create new card account"]],
};

function choiceOf(value: string, account: MercuryAccount): MercuryMappingChoice | null {
  if (value === "") return null;
  if (value === IGNORE) return { ignore: true };
  if (value.startsWith("create:")) {
    return { create: { name: account.name, kind: value.slice("create:".length) as SourceAccountKind } };
  }
  return { sourceAccountId: value };
}

const selectValue = (a: MercuryAccount): string => {
  if (a.mapping === null) return "";
  return a.ignored ? IGNORE : (a.sourceAccountId ?? "");
};

/** Source accounts this Mercury account may sync into: the right class and not taken by another Mercury account. */
function candidates(a: MercuryAccount, all: MercuryAccount[], sources: SourceAccount[]): SourceAccount[] {
  const taken = new Set(all.flatMap((o) => (o !== a && o.mapping && o.sourceAccountId ? [o.sourceAccountId] : [])));
  const cls = a.source === "credit" ? "card" : "bank";
  return sources.filter((s) => !s.archived && s.accountClass === cls && !taken.has(s.id));
}

interface RowProps {
  account: MercuryAccount;
  options: SourceAccount[];
  sourceName: (id: string) => string;
  busy: boolean;
  onChoose: (choice: MercuryMappingChoice) => void;
  onCheck: () => void;
}

function MapsTo({ account, options, busy, onChoose }: RowProps) {
  return (
    <select
      className="mb-input"
      aria-label={`Maps to for ${account.name}`}
      value={selectValue(account)}
      disabled={busy}
      onChange={(e) => {
        const choice = choiceOf(e.target.value, account);
        if (choice) onChoose(choice);
      }}
    >
      {account.mapping === null ? <option value="">Choose…</option> : null}
      {options.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
      {CREATE[account.source].map(([kind, label]) => (
        <option key={kind} value={`create:${kind}`}>
          {label}
        </option>
      ))}
      <option value={IGNORE}>Don't sync</option>
    </select>
  );
}

function Status({ account: a, sourceName, busy, onChoose, onCheck }: RowProps) {
  const suggested = a.syncState === "unmapped" && a.proposal && "sourceAccountId" in a.proposal ? a.proposal : null;
  const checkable = a.syncState === "paused" || a.syncState === "signUnchecked";
  return (
    <>
      <p>{a.statusText}</p>
      {suggested ? (
        <p className="mb-settings__value">
          <span>{`Suggested: ${sourceName(suggested.sourceAccountId)}`}</span>
          <Button
            size="sm"
            disabled={busy}
            aria-label={`Confirm ${sourceName(suggested.sourceAccountId)} for ${a.name}`}
            onClick={() => onChoose({ sourceAccountId: suggested.sourceAccountId })}
          >
            Confirm
          </Button>
        </p>
      ) : null}
      {a.syncState === "paused" && a.cardSignEvidence?.length ? (
        <ul className="mb-settings__text">
          {a.cardSignEvidence.map((e) => (
            <li key={e.method}>{e.detail}</li>
          ))}
        </ul>
      ) : null}
      {checkable ? (
        <Button size="sm" disabled={busy} onClick={onCheck}>
          Check again
        </Button>
      ) : null}
    </>
  );
}

/** A row's anchor: Home's "Choose" (a paused account) links to `/settings#mercury-account-<id>`. */
const rowAnchor = (a: MercuryAccount): string => `mercury-account-${a.mercuryAccountId}`;

function MappingRow(props: RowProps) {
  useHashTarget(rowAnchor(props.account), true);
  return (
    <tr id={rowAnchor(props.account)}>
      <th scope="row">{props.account.name}</th>
      <td className="mb-num">{props.account.last4 ?? "—"}</td>
      <td>
        <MapsTo {...props} />
      </td>
      <td>
        <Status {...props} />
      </td>
    </tr>
  );
}

/** Settings → Mercury connection: which source account each Mercury account syncs into, and whether it can. */
export function AccountMapping() {
  const accounts = useMercuryAccounts();
  const sources = useSourceAccounts();
  const refresh = useRefreshMercuryAccounts();
  const setMapping = useSetMercuryMapping();
  const detect = useDetectMercurySign();
  const rows = accounts.data ?? [];
  const all = sources.data ?? [];
  const sourceName = (id: string) => all.find((s) => s.id === id)?.name ?? "an existing account";
  const busy = setMapping.isPending || detect.isPending || refresh.isPending;
  const failure = accounts.error ?? refresh.error ?? setMapping.error ?? detect.error;
  return (
    <div className="mb-mercury__accounts">
      <h3 className="mb-section-title">Accounts</h3>
      <p className="mb-settings__text">Choose which account in your books each Mercury account syncs into.</p>
      <ErrorAlert message={failure ? `Mercury accounts: ${failure.message}` : null} />
      {rows.length === 0 ? <p className="mb-muted">No Mercury accounts listed yet.</p> : null}
      {rows.length > 0 ? (
        <table className="mb-mini-table mb-mercury__table" aria-label="Mercury accounts">
          <thead>
            <tr>
              <th scope="col">Mercury account</th>
              <th scope="col">Last 4</th>
              <th scope="col">Maps to</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <MappingRow
                key={a.mercuryAccountId}
                account={a}
                options={candidates(a, rows, all)}
                sourceName={sourceName}
                busy={busy}
                onChoose={(choice) => setMapping.mutate({ mercuryAccountId: a.mercuryAccountId, choice })}
                onCheck={() => detect.mutate({ mercuryAccountId: a.mercuryAccountId })}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      <div className="mb-settings__actions">
        <Button disabled={busy} onClick={() => refresh.mutate(undefined)}>
          {refresh.isPending ? "Refreshing…" : "Refresh accounts from Mercury"}
        </Button>
      </div>
    </div>
  );
}
