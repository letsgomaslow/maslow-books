import { useState } from "react";
import { useReorderRules, useRules, useSaveRule, useSourceAccounts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Rule } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { RuleForm } from "./RuleForm";

const DIRECTION: Record<"in" | "out" | "any", string> = { in: "money in", out: "money out", any: "transaction" };

/** `When a money out description contains "GITHUB" or "ZOOM", put it in Software.` (spec §5.11) */
export function ruleSentence(r: Rule): string {
  const words = r.match.descriptionContains.map((w) => `"${w}"`).join(" or ");
  return `When a ${DIRECTION[r.match.direction ?? "any"]} description contains ${words}, put it in ${r.ledgerName}.`;
}

/** `10.00–50.00`, `From 10.00`, `Up to 50.00`, or `Any amount`. */
function amountRange(r: Rule): string {
  const { minCents: min, maxCents: max } = r.match;
  if (min !== undefined && max !== undefined) return `${formatCents(min)}–${formatCents(max)}`;
  if (min !== undefined) return `From ${formatCents(min)}`;
  if (max !== undefined) return `Up to ${formatCents(max)}`;
  return "Any amount";
}

/** The ids with `index` moved one place up (−1) or down (+1). */
function moved(ids: string[], index: number, by: -1 | 1): string[] {
  const next = [...ids];
  const [id] = next.splice(index, 1);
  if (id !== undefined) next.splice(index + by, 0, id);
  return next;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : "Something went wrong");

interface RowProps {
  rule: Rule;
  index: number;
  count: number;
  accountName: string;
  readOnly: boolean;
  onMove: (index: number, by: -1 | 1) => void;
  onToggle: (rule: Rule) => void;
  onEdit: (rule: Rule) => void;
}

type OrderProps = Pick<RowProps, "index" | "count" | "readOnly" | "onMove"> & { name: string };

/** Move up / Move down: buttons, so the order is keyboard-operable. */
function OrderButtons({ name, index, count, readOnly, onMove }: OrderProps) {
  const button = (by: -1 | 1, word: "up" | "down", disabled: boolean) => (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Move ${name} ${word}`}
      disabled={disabled}
      onClick={() => onMove(index, by)}
    >
      {word === "up" ? "Up" : "Down"}
    </Button>
  );
  return (
    <span className="mb-rules__order">
      {button(-1, "up", readOnly || index === 0)}
      {button(1, "down", readOnly || index === count - 1)}
    </span>
  );
}

/** The Enabled switch, with its state as text ("On" / "Off"). */
function EnabledSwitch({ rule, readOnly, onToggle }: Pick<RowProps, "rule" | "readOnly" | "onToggle">) {
  return (
    <label className="mb-switch">
      <input
        type="checkbox"
        role="switch"
        aria-checked={rule.enabled}
        aria-label={`Enabled: ${rule.name}`}
        checked={rule.enabled}
        disabled={readOnly}
        onChange={() => onToggle(rule)}
      />
      <span aria-hidden="true">{rule.enabled ? "On" : "Off"}</span>
    </label>
  );
}

function RuleRow({ rule, index, count, accountName, readOnly, onMove, onToggle, onEdit }: RowProps) {
  const last = rule.lastAppliedAt ? formatDate(rule.lastAppliedAt.slice(0, 10), "long") : "Never";
  return (
    <StackRow>
      <StackCell>
        <OrderButtons name={rule.name} index={index} count={count} readOnly={readOnly} onMove={onMove} />
      </StackCell>
      <StackCell className="mb-stack__lead">{rule.name}</StackCell>
      <StackCell>{ruleSentence(rule)}</StackCell>
      <StackCell>{accountName}</StackCell>
      <StackCell>{amountRange(rule)}</StackCell>
      <StackCell className="mb-num" data-label="Hits">
        {rule.hitCount}
      </StackCell>
      <StackCell data-label="Last applied">{last}</StackCell>
      <StackCell>
        <EnabledSwitch rule={rule} readOnly={readOnly} onToggle={onToggle} />
      </StackCell>
      <StackCell>
        {readOnly ? null : (
          <Button size="sm" aria-label={`Edit ${rule.name}`} onClick={() => onEdit(rule)}>
            Edit
          </Button>
        )}
      </StackCell>
    </StackRow>
  );
}

const HEADINGS = [
  "Order",
  "Name",
  "What it does",
  "Account",
  "Amount range",
  "Hits",
  "Last applied",
  "Enabled",
  "Actions",
];

/** Reordering and turning a rule on or off; failures are toasts. */
function useRuleActions(rules: Rule[]) {
  const toast = useToast();
  const reorder = useReorderRules();
  const save = useSaveRule();
  const fail = (what: string) => (e: unknown) => toast.show(`Could not ${what}: ${messageOf(e)}`, { tone: "error" });
  const move = (index: number, by: -1 | 1) =>
    reorder
      .mutateAsync({
        ids: moved(
          rules.map((r) => r.id),
          index,
          by,
        ),
      })
      .catch(fail("move the rule"));
  const toggle = (r: Rule) => {
    const input = { name: r.name, enabled: !r.enabled, match: r.match, ledgerId: r.ledgerId };
    save.mutateAsync({ id: r.id, input }).catch(fail("change the rule"));
  };
  return { move, toggle };
}

interface TableProps {
  rules: Rule[];
  accountName: (id: string | undefined) => string;
  readOnly: boolean;
  onEdit: (rule: Rule) => void;
}

function RulesTable({ rules, accountName, readOnly, onEdit }: TableProps) {
  const actions = useRuleActions(rules);
  return (
    <StackTable className="mb-mini-table mb-rules__table mb-stack">
      <caption className="mb-sr-only">Rules</caption>
      <StackHead>
        <StackRow>
          {HEADINGS.map((h) => (
            <StackTh key={h} scope="col">
              {h}
            </StackTh>
          ))}
        </StackRow>
      </StackHead>
      <StackBody>
        {rules.map((r, i) => (
          <RuleRow
            key={r.id}
            rule={r}
            index={i}
            count={rules.length}
            accountName={accountName(r.match.sourceAccountId)}
            readOnly={readOnly}
            onMove={actions.move}
            onToggle={actions.toggle}
            onEdit={onEdit}
          />
        ))}
      </StackBody>
    </StackTable>
  );
}

/** `/rules`: the rules in the order they are tried, each editable, with "New rule". */
export function RulesScreen() {
  const { readOnly } = useCompany();
  const rules = useRules();
  const accounts = useSourceAccounts().data ?? [];
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const list = rules.data ?? [];
  const accountName = (id: string | undefined) =>
    id ? (accounts.find((a) => a.id === id)?.name ?? "Unknown account") : "Any account";
  return (
    <div className="mb-rules">
      <PageHeader
        title="Rules"
        subtitle="Tell the app how to sort a payee, so you don't have to each time."
        actions={
          readOnly ? null : (
            <Button variant="primary" size="lg" onClick={() => setEditing("new")}>
              New rule
            </Button>
          )
        }
      />
      <p className="mb-muted">Rules are tried top to bottom; the first that matches categorizes the transaction.</p>
      <ErrorAlert message={rules.error ? `Could not load rules: ${rules.error.message}` : null} />
      {rules.isPending ? <p className="mb-muted">Loading rules…</p> : null}
      {rules.data && list.length === 0 ? (
        <EmptyState
          message="No rules yet. When you categorize the same payee twice, the app offers to make one."
          action={{ label: "See transactions", to: "/transactions" }}
        />
      ) : null}
      {list.length > 0 ? (
        <RulesTable rules={list} accountName={accountName} readOnly={readOnly} onEdit={setEditing} />
      ) : null}
      {editing ? <RuleForm rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
