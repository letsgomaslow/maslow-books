import { type FormEvent, useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import {
  useApplyRule,
  useLedgers,
  useRulePreview,
  useRuleSuggestion,
  useSaveRule,
  useSourceAccounts,
} from "../../api/hooks";
import type { Rule, RuleMatch } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker, withoutLedgers } from "../../components/LedgerPicker";
import { SidePanel } from "../../components/SidePanel";
import { useToast } from "../../components/Toast";
import { formatCents, parseDecimalCents } from "../../format/money";

interface Draft {
  name: string;
  /** Comma-separated: any of them matches. */
  words: string;
  direction: "" | "in" | "out";
  sourceAccountId: string;
  /** Dollars, as typed. */
  min: string;
  max: string;
  ledgerId: string | null;
}

const EMPTY: Draft = { name: "", words: "", direction: "", sourceAccountId: "", min: "", max: "", ledgerId: null };

function draftOf(rule: { name: string; match: RuleMatch; ledgerId: string }): Draft {
  const m = rule.match;
  return {
    name: rule.name,
    words: m.descriptionContains.join(", "),
    direction: m.direction ?? "",
    sourceAccountId: m.sourceAccountId ?? "",
    min: m.minCents === undefined ? "" : formatCents(m.minCents),
    max: m.maxCents === undefined ? "" : formatCents(m.maxCents),
    ledgerId: rule.ledgerId,
  };
}

/** The draft as a `RuleMatch`, or null while it says nothing to look for or an amount can't be read. */
function matchOf(d: Draft): RuleMatch | null {
  const words = d.words
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return null;
  const match: RuleMatch = { descriptionContains: words };
  if (d.direction) match.direction = d.direction;
  if (d.sourceAccountId) match.sourceAccountId = d.sourceAccountId;
  for (const [key, text] of [
    ["minCents", d.min],
    ["maxCents", d.max],
  ] as const) {
    if (text.trim() === "") continue;
    const cents = parseDecimalCents(text);
    if (cents === null || cents < 0n) return null;
    match[key] = cents.toString();
  }
  return match;
}

/** The draft: the rule being edited, else the entry's suggestion once it loads, else empty. */
function useDraft(rule: Rule | null, fromEntryId: string | null) {
  const suggested = useRuleSuggestion(rule ? null : fromEntryId).data?.suggested;
  const [draft, setDraft] = useState<Draft>(() => (rule ? draftOf(rule) : EMPTY));
  useEffect(() => {
    if (suggested) setDraft(draftOf(suggested));
  }, [suggested]);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  return { draft, set };
}

/** "Matches 14 unreviewed, uncategorized transactions": what saving and applying would change, as text. */
function usePreviewText(match: RuleMatch | null) {
  const deferred = useDeferredValue(match);
  const preview = useRulePreview(deferred);
  const count = preview.data?.count ?? null;
  const text =
    match === null
      ? "Enter words to look for to see what this rule matches."
      : count === null
        ? "Counting matching transactions…"
        : `Matches ${count} unreviewed, uncategorized ${count === 1 ? "transaction" : "transactions"}`;
  return { text, count: match === null ? null : count };
}

/** Direction and account: either, or any, unless the owner narrows them. */
function ScopeFields({ id, draft, set }: { id: string; draft: Draft; set: (p: Partial<Draft>) => void }) {
  const accounts = useSourceAccounts().data ?? [];
  return (
    <>
      <div className="mb-field">
        <label htmlFor={`${id}-direction`} className="mb-field__label">
          Direction
        </label>
        <select
          id={`${id}-direction`}
          className="mb-select"
          value={draft.direction}
          onChange={(e) => set({ direction: e.target.value as Draft["direction"] })}
        >
          <option value="">Money in or out</option>
          <option value="out">Money out</option>
          <option value="in">Money in</option>
        </select>
      </div>
      <div className="mb-field">
        <label htmlFor={`${id}-account`} className="mb-field__label">
          Account
        </label>
        <select
          id={`${id}-account`}
          className="mb-select"
          value={draft.sourceAccountId}
          onChange={(e) => set({ sourceAccountId: e.target.value })}
        >
          <option value="">Any account</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

function MatchFields({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  const id = useId();
  const input = (key: "name" | "words" | "min" | "max", label: string, hint?: string) => (
    <div className="mb-field">
      <label htmlFor={`${id}-${key}`} className="mb-field__label">
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        className="mb-input"
        value={draft[key]}
        placeholder={hint}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  );
  return (
    <>
      {input("name", "Rule name")}
      {input("words", "If description contains", "Words, separated by commas")}
      <ScopeFields id={id} draft={draft} set={set} />
      <div className="mb-rule-form__range">
        {input("min", "Amount from", "0.00")}
        {input("max", "Amount to", "0.00")}
      </div>
    </>
  );
}

interface FooterProps {
  formId: string;
  ready: boolean;
  /** The preview's count; "Save and apply to those N" shows only when it is above zero. */
  count: number | null;
  onCancel: () => void;
  onApply: () => void;
  /** Set once the rule saved but applying it failed: only the apply is tried again. */
  retry: (() => void) | null;
}

function FormFooter({ formId, ready, count, onCancel, onApply, retry }: FooterProps) {
  if (retry) {
    return (
      <>
        <Button onClick={onCancel}>Close</Button>
        <Button variant="primary" onClick={retry}>
          Try applying again
        </Button>
      </>
    );
  }
  return (
    <>
      <Button onClick={onCancel}>Cancel</Button>
      <Button type="submit" form={formId} disabled={!ready}>
        Save
      </Button>
      {count !== null && count > 0 ? (
        <Button variant="primary" disabled={!ready} onClick={onApply}>
          {`Save and apply to those ${count}`}
        </Button>
      ) : null}
    </>
  );
}

/** The toast for a saved (and maybe applied) rule. */
const savedText = (r: Rule, updated: number | null): string =>
  `Rule saved: ${r.name}${updated === null ? "" : `; ${updated} categorized`}`;

/**
 * Save (and maybe apply). A rule that saves but fails to apply is kept as `applyFailed`: the form stays open with
 * the server's reason, and "Try applying again" retries only the apply (the rule is never saved twice).
 */
function useSubmit(opts: { rule: Rule | null; draft: Draft; match: RuleMatch | null; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveRule();
  const apply = useApplyRule();
  const [applyFailed, setApplyFailed] = useState<{ rule: Rule; message: string } | null>(null);
  const applyTo = async (saved: Rule) => {
    try {
      const { updated } = await apply.mutateAsync({ id: saved.id });
      toast.show(savedText(saved, updated), { tone: "success" });
      opts.onClose();
    } catch (e) {
      setApplyFailed({ rule: saved, message: e instanceof Error ? e.message : "Something went wrong" });
    }
  };
  const run = async (andApply: boolean) => {
    const { match, draft, rule } = opts;
    if (!match || !draft.ledgerId) return;
    const input = { name: draft.name.trim(), match, ledgerId: draft.ledgerId, enabled: rule?.enabled ?? true };
    const saved = await save.mutateAsync({ id: rule?.id, input }).catch(() => null);
    if (!saved) return;
    if (andApply) return applyTo(saved);
    toast.show(savedText(saved, null), { tone: "success" });
    opts.onClose();
  };
  const retryApply = () => {
    if (applyFailed) void applyTo(applyFailed.rule);
  };
  const problem = applyFailed
    ? `The rule was saved, but applying it failed: ${applyFailed.message}`
    : save.error
      ? `Could not save the rule: ${save.error.message}`
      : null;
  return { run, retryApply, applyFailed, problem, busy: save.isPending || apply.isPending };
}

export interface RuleFormProps {
  onClose: () => void;
  /** The rule to change; null for a new one. */
  rule?: Rule | null;
  /** Prefill a new rule from how this entry is categorized (`GET /entries/:entryId/rule-suggestion`). */
  fromEntryId?: string | null;
}

/** A rule in a side panel: what it matches, its category, a live preview, "Save" and "Save and apply to those N". */
export function RuleForm({ onClose, rule = null, fromEntryId = null }: RuleFormProps) {
  const formId = useId();
  const accounts = useSourceAccounts().data ?? [];
  // A rule applies to every statement: it never books to an account's own ledger (final review B m9).
  const ledgers = withoutLedgers(
    useLedgers().data ?? [],
    accounts.map((a) => a.ledgerId),
  );
  const { draft, set } = useDraft(rule, fromEntryId);
  const match = useMemo(() => matchOf(draft), [draft]);
  const preview = usePreviewText(match);
  const submit = useSubmit({ rule, draft, match, onClose });
  const ready = match !== null && draft.ledgerId !== null && !submit.busy;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) void submit.run(false);
  };
  const footer = (
    <FormFooter
      formId={formId}
      ready={ready}
      count={preview.count}
      onCancel={onClose}
      onApply={() => void submit.run(true)}
      retry={submit.applyFailed ? submit.retryApply : null}
    />
  );
  return (
    <SidePanel open onClose={onClose} title={rule ? `Edit rule: ${rule.name}` : "New rule"} footer={footer} width={480}>
      <form id={formId} className="mb-rule-form" onSubmit={onSubmit}>
        <MatchFields draft={draft} set={set} />
        <LedgerPicker
          label="Then category"
          ledgers={ledgers}
          value={draft.ledgerId}
          onChange={(ledgerId) => set({ ledgerId })}
        />
        <p className="mb-rule-form__preview" aria-live="polite">
          {preview.text}
        </p>
        <ErrorAlert message={submit.problem} />
      </form>
    </SidePanel>
  );
}
