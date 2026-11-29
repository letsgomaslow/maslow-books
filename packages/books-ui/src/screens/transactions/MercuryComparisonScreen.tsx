import { useId, useState } from "react";
import { Link } from "react-router";
import { useMercuryComparison, usePullMercuryBooks, useShadowDecision } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ShadowFilter, ShadowReport, ShadowRow, ShadowSource } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { screenError } from "../../components/loadState";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { MakeRuleDialog } from "./MakeRuleDialog";

const SOURCE_TEXT: Record<ShadowSource, string> = {
  rule: "Rule",
  user: "You",
  transfer: "Transfer",
  uncategorized: "Uncategorized",
  ai: "AI suggestion",
};
const FILTERS: { id: ShadowFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "disagree", label: "Disagreements" },
  { id: "agree", label: "Agreements" },
  { id: "mercuryOnly", label: "Only in Mercury Books" },
];

const names = (ledgers: { name: string }[]): string => ledgers.map((l) => l.name).join(", ") || "—";

export function oursText(row: ShadowRow): string {
  const source = row.ours.ruleName ? `Rule: ${row.ours.ruleName}` : SOURCE_TEXT[row.ours.source];
  return `${names(row.ours.ledgers)} (${source})`;
}

export function mercuryText(row: ShadowRow): string {
  const method = row.mercury.method ?? "unknown method";
  const confidence = row.mercury.confidence === null ? "" : `, ${Math.round(row.mercury.confidence * 100)}%`;
  return `${names(row.mercury.ledgers)} (${method}${confidence})`;
}

const DECISION_TEXT = { useMercury: " · Used Mercury's", keepOurs: " · Kept ours" } as const;

function Headline({ report }: { report: ShadowReport }) {
  return (
    <>
      <p className="mb-comparison__headline">
        {report.agreementPct === null
          ? "Nothing to compare yet"
          : `We agree with Mercury Books on ${report.agreementPct}% of ${report.compared} transactions`}
      </p>
      {report.frozenOn ? (
        <p role="note">{`Mercury Books ended on ${formatDate(report.frozenOn, "long")}; this comparison is final.`}</p>
      ) : null}
      {report.pausedMessage ? <p className="mb-report__error">{report.pausedMessage}</p> : null}
    </>
  );
}

const PULL_TEXT = {
  booksEnded: "Mercury Books has ended; the comparison is final.",
  notFound: "Mercury Books didn't answer (404). The comparison stays paused.",
  forbidden: "Mercury Books refused access (403). The comparison stays paused.",
} as const;

/** "Pull again": reads Mercury Books now; says what happened. */
function PullAgain() {
  const pull = usePullMercuryBooks();
  const [said, setSaid] = useState<string | null>(null);
  const run = async () => {
    const r = await pull.mutateAsync(undefined).catch(() => null);
    if (r) setSaid(r.stopped ? PULL_TEXT[r.stopped] : `Pulled ${r.fetched} categorizations from Mercury Books.`);
  };
  return (
    <div className="mb-settings__actions">
      <Button disabled={pull.isPending} onClick={() => void run()}>
        {pull.isPending ? "Pulling…" : "Pull again"}
      </Button>
      {said ? <p role="status">{said}</p> : null}
      <ErrorAlert message={pull.error ? `Could not pull from Mercury Books: ${pull.error.message}` : null} />
    </div>
  );
}

function ByMethod({ report }: { report: ShadowReport }) {
  return (
    <table className="mb-mini-table" aria-label="Agreement by method">
      <thead>
        <tr>
          <th scope="col">Mercury's method</th>
          <th scope="col">Ours</th>
          <th scope="col">Transactions</th>
          <th scope="col">Agree</th>
        </tr>
      </thead>
      <tbody>
        {report.byMethod.map((m) => (
          <tr key={`${m.mercuryMethod}-${m.oursSource}`}>
            <td>{m.mercuryMethod}</td>
            <td>{SOURCE_TEXT[m.oursSource]}</td>
            <td className="mb-num">{m.n}</td>
            <td className="mb-num">{m.agree}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface RowActions {
  decide: (row: ShadowRow, decision: "useMercury" | "keepOurs") => void;
  makeRule: (row: ShadowRow) => void;
  busy: boolean;
  readOnly: boolean;
}

function Actions({ row, a }: { row: ShadowRow; a: RowActions }) {
  if (!row.entryId || a.readOnly) return null;
  const what = row.description;
  return (
    <div className="mb-tasks-table__buttons">
      {row.locked ? (
        <Link to={`/cleanup-tasks?correct=${row.entryId}`} aria-label={`Fix in a later month for ${what}`}>
          Fix in a later month
        </Link>
      ) : (
        <Button
          size="sm"
          disabled={a.busy}
          aria-label={`Use Mercury's for ${what}`}
          onClick={() => a.decide(row, "useMercury")}
        >
          Use Mercury's
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={a.busy}
        aria-label={`Keep ours for ${what}`}
        onClick={() => a.decide(row, "keepOurs")}
      >
        Keep ours
      </Button>
      <Button size="sm" variant="ghost" aria-label={`Make a rule for ${what}`} onClick={() => a.makeRule(row)}>
        Make a rule
      </Button>
    </div>
  );
}

function Rows({ rows, a }: { rows: ShadowRow[]; a: RowActions }) {
  return (
    <StackTable className="mb-mini-table mb-comparison__rows mb-stack" aria-label="Transactions compared">
      <StackHead>
        <StackRow>
          <StackTh scope="col">Date</StackTh>
          <StackTh scope="col">Description</StackTh>
          <StackTh scope="col">Amount</StackTh>
          <StackTh scope="col">Ours</StackTh>
          <StackTh scope="col">Mercury's</StackTh>
          <StackTh scope="col">Agree</StackTh>
          <StackTh scope="col">
            <span className="mb-sr-only">Actions</span>
          </StackTh>
        </StackRow>
      </StackHead>
      <StackBody>
        {rows.map((r) => (
          <StackRow key={r.entryId ?? `${r.description}-${r.amountCents}`}>
            <StackCell>{r.date ? formatDate(r.date, "grid") : ""}</StackCell>
            <StackTh scope="row" className="mb-stack__lead">
              {r.description}
            </StackTh>
            <StackCell className="mb-num mb-stack__end">{formatCents(r.amountCents)}</StackCell>
            <StackCell data-label="Ours">{oursText(r)}</StackCell>
            <StackCell data-label="Mercury's">{mercuryText(r)}</StackCell>
            <StackCell>{`${r.agree ? "Agrees" : "Disagrees"}${r.decision ? DECISION_TEXT[r.decision] : ""}`}</StackCell>
            <StackCell>
              <Actions row={r} a={a} />
            </StackCell>
          </StackRow>
        ))}
      </StackBody>
    </StackTable>
  );
}

function useRowActions(onRule: (row: ShadowRow) => void): RowActions {
  const decision = useShadowDecision();
  const toast = useToast();
  const { readOnly } = useCompany();
  const decide = (row: ShadowRow, choice: "useMercury" | "keepOurs") => {
    if (!row.entryId) return;
    decision.mutate(
      { entryId: row.entryId, decision: choice },
      {
        onSuccess: () =>
          toast.show(choice === "useMercury" ? `Used Mercury's: ${row.description}` : `Kept ours: ${row.description}`, {
            tone: "success",
          }),
        onError: (e) => toast.show(`Could not save that: ${e.message}`, { tone: "error" }),
      },
    );
  };
  return { decide, makeRule: onRule, busy: decision.isPending, readOnly };
}

/** Transactions → Mercury comparison: our categories against Mercury Books', with what to do about each. */
export function MercuryComparisonScreen() {
  const [filter, setFilter] = useState<ShadowFilter>("all");
  const [ruleFor, setRuleFor] = useState<ShadowRow | null>(null);
  const report = useMercuryComparison({ filter });
  const actions = useRowActions(setRuleFor);
  const filterId = useId();
  const { readOnly } = useCompany();
  const r = report.data;
  const failed = screenError(report);
  return (
    <div className="mb-comparison">
      <PageHeader title="Mercury comparison" />
      <ErrorAlert message={failed ? `Could not load the comparison: ${failed.message}` : null} />
      {r ? <Headline report={r} /> : <p className="mb-report__loading">Loading the comparison…</p>}
      {r && !readOnly && (r.pausedMessage || r.frozenOn) ? <PullAgain /> : null}
      {r && r.byMethod.length > 0 ? <ByMethod report={r} /> : null}
      <div className="mb-field">
        <label htmlFor={filterId} className="mb-field__label">
          Show
        </label>
        <select
          id={filterId}
          className="mb-input"
          value={filter}
          onChange={(e) => setFilter(e.target.value as ShadowFilter)}
        >
          {FILTERS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      {r ? <Rows rows={r.rows} a={actions} /> : null}
      {ruleFor ? <MakeRuleDialog row={ruleFor} onClose={() => setRuleFor(null)} /> : null}
    </div>
  );
}
