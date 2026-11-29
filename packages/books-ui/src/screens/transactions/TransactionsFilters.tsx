import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { Badge, LedgerNode, ReviewStatus, TagGroup, TransactionFilter } from "../../api/types";
import { Button } from "../../components/Button";
import { HelpTerm } from "../../components/HelpTerm";
import { Icon } from "../../components/icons";
import { LedgerPicker } from "../../components/LedgerPicker";
import { usePeriod } from "../../components/shell/period";
import { useNarrow } from "../../components/shell/useNarrow";
import { Tabs } from "../../components/Tabs";
import { parseDecimalCents } from "../../format/money";
import { TransactionsExportButton } from "./TransactionsExport";

export const BADGE_LABEL: Record<Badge, string> = {
  auto: "Auto",
  rule: "Rule",
  manual: "Manual",
  matched: "Matched",
  uncategorized: "Uncategorized",
};
const METHODS = Object.keys(BADGE_LABEL) as Badge[];

type Tab = NonNullable<TransactionFilter["tab"]>;
export type TransactionSort = NonNullable<TransactionFilter["sort"]>;
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bank", label: "Bank" },
  { id: "card", label: "Credit card" },
];
const SORTS: TransactionSort[] = ["dateDesc", "dateAsc", "amountDesc", "amountAsc"];

/** The filter state, as kept in the URL search params of the same names. */
export interface FilterValues {
  tab: Tab;
  review: ReviewStatus | null;
  /** `method=auto,rule` */
  methods: Badge[];
  /** Source account id. */
  account: string | null;
  /** Ledger id of the category. */
  category: string | null;
  /** Description / counterparty search. */
  q: string;
  /** Amounts as typed (dollars), compared against the absolute amount. */
  min: string;
  max: string;
  sort: TransactionSort;
  /** One import batch's transactions (`?batch=<id>`, from the import summary), whatever their dates. */
  batch: string | null;
  /** Tag ids (`tags=a,b`): rows carrying any of them. */
  tags: string[];
}
type ParamName = "tab" | "review" | "method" | "account" | "category" | "q" | "min" | "max" | "sort" | "batch" | "tags";
export type FilterPatch = Partial<Record<ParamName, string | null>>;

const oneOf = <T extends string>(options: readonly T[], value: string | null): T | null =>
  options.find((o) => o === value) ?? null;

function readValues(p: URLSearchParams): FilterValues {
  return {
    tab: oneOf(["all", "bank", "card"] as const, p.get("tab")) ?? "all",
    review: oneOf(["reviewed", "unreviewed"] as const, p.get("review")),
    methods: (p.get("method") ?? "").split(",").flatMap((m) => oneOf(METHODS, m) ?? []),
    account: p.get("account") || null,
    category: p.get("category") || null,
    q: p.get("q") ?? "",
    min: p.get("min") ?? "",
    max: p.get("max") ?? "",
    sort: oneOf(SORTS, p.get("sort")) ?? "dateDesc",
    batch: p.get("batch") || null,
    tags: (p.get("tags") ?? "").split(",").filter((t) => t !== ""),
  };
}

/** Absolute cents of a typed amount, as the API's integer string; undefined when blank or malformed. */
function centsParam(typed: string): string | undefined {
  const cents = parseDecimalCents(typed);
  if (cents === null) return undefined;
  return (cents < 0n ? -cents : cents).toString();
}

function toFilter(v: FilterValues, from: string, to: string): Omit<TransactionFilter, "limit" | "offset"> {
  return {
    // An import's transactions are shown whatever the period.
    from: v.batch ? undefined : from,
    to: v.batch ? undefined : to,
    batchId: v.batch ?? undefined,
    tab: v.tab === "all" ? undefined : v.tab,
    review: v.review ?? undefined,
    badges: v.methods.length > 0 ? v.methods : undefined,
    sourceAccountId: v.account ?? undefined,
    ledgerId: v.category ?? undefined,
    search: v.q.trim() || undefined,
    minCents: centsParam(v.min),
    maxCents: centsParam(v.max),
    sort: v.sort,
    tags: v.tags.length > 0 ? v.tags : undefined,
  };
}

/**
 * The Transactions filters, read from and written to the URL (with the shell's period `from`/`to`), so a
 * filtered view is a link. Updates replace the history entry rather than pushing one per keystroke.
 */
export function useTransactionFilters() {
  const [params, setParams] = useSearchParams();
  const { from, to } = usePeriod();
  const search = params.toString();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `search` is the value of `params`
  const values = useMemo(() => readValues(params), [search]);
  const filter = useMemo(() => toFilter(values, from, to), [values, from, to]);
  const update = useCallback(
    (patch: FilterPatch) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const active =
    values.tab !== "all" ||
    values.review !== null ||
    values.methods.length > 0 ||
    values.account !== null ||
    values.category !== null ||
    values.q !== "" ||
    values.min !== "" ||
    values.max !== "" ||
    values.batch !== null ||
    values.tags.length > 0;
  const clear = useCallback(
    () =>
      update({
        tab: null,
        review: null,
        method: null,
        account: null,
        category: null,
        q: null,
        min: null,
        max: null,
        batch: null,
        tags: null,
      }),
    [update],
  );
  return { values, filter, update, clear, active };
}

export interface TransactionsFiltersProps {
  values: FilterValues;
  /** The API filter the values make: Export XLSX saves every row it matches. */
  filter: Omit<TransactionFilter, "limit" | "offset">;
  update: (patch: FilterPatch) => void;
  clear: () => void;
  active: boolean;
  /** Source accounts to offer (there is no account list route: the screen collects them from rows). */
  accounts: { id: string; name: string }[];
  ledgers: LedgerNode[];
  /** `code name` of the filtered category, shown if that ledger is archived (and so not offered). */
  categoryLabel?: string;
  /** The company's tags, for the Tags filter (hidden while there are none and none is chosen). */
  tagGroups: TagGroup[];
}

/** Tabs All / Bank / Credit card, the search box, Export XLSX, and the filter bar (Mercury's Transactions toolbar). */
export function TransactionsFilters(props: TransactionsFiltersProps) {
  const { values, update } = props;
  return (
    <div className="mb-tx-toolbar">
      <div className="mb-tx-toolbar__top">
        <Tabs
          label="Account type"
          tabs={TABS}
          value={values.tab}
          onChange={(id) => update({ tab: id === "all" ? null : id })}
        />
        <div className="mb-tx-toolbar__end">
          <TypedFilter
            label="Search description"
            type="search"
            placeholder="Search description or counterparty"
            value={values.q}
            onCommit={(q) => update({ q })}
          />
          <TransactionsExportButton filter={props.filter} />
        </div>
      </div>
      <FiltersFold {...props} />
    </div>
  );
}

/** How many of the filter bar's filters are on (the tabs and search sit above it, always in view). */
export function filtersOn(v: FilterValues): number {
  const on = [
    v.review !== null,
    v.methods.length > 0,
    v.account !== null,
    v.category !== null,
    v.tags.length > 0,
    v.min !== "" || v.max !== "",
    v.batch !== null,
  ];
  return on.filter(Boolean).length;
}

/**
 * Ruling R21: on a phone the filter bar folds away under "Filters" ("Filters (2 on)"), open whenever a filter is on,
 * so an active filter is never hidden. Wide windows show the bar as before. The filters themselves are unchanged.
 */
function FiltersFold(props: TransactionsFiltersProps) {
  const narrow = useNarrow();
  const on = filtersOn(props.values);
  const [open, setOpen] = useState(on > 0);
  useEffect(() => {
    if (on > 0) setOpen(true);
  }, [on]);
  if (!narrow) return <FilterBar {...props} />;
  return (
    <details className="mb-fold mb-tx-filters-fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="mb-fold__summary">
        <span className="mb-fold__title">{on > 0 ? `Filters (${on} on)` : "Filters"}</span>
        <span className="mb-fold__toggle" aria-hidden="true" />
      </summary>
      <div className="mb-tx-filters-fold__body">
        <FilterBar {...props} />
      </div>
    </details>
  );
}

const REVIEW_OPTIONS = [
  { value: "", label: "All" },
  { value: "unreviewed", label: "To review" },
  { value: "reviewed", label: "Reviewed" },
];

function FilterBar(props: TransactionsFiltersProps) {
  const { values, update, clear, active, accounts, ledgers, categoryLabel } = props;
  return (
    <fieldset className="mb-tx-filters">
      <legend className="mb-sr-only">Filters</legend>
      <SelectFilter
        label="Review"
        value={values.review ?? ""}
        options={REVIEW_OPTIONS}
        onChange={(review) => update({ review })}
      />
      <MethodChips selected={values.methods} onChange={(method) => update({ method })} />
      <SelectFilter
        label="Account"
        value={values.account ?? ""}
        options={[{ value: "", label: "All accounts" }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]}
        onChange={(account) => update({ account })}
      />
      <CategoryFilter
        value={values.category}
        label={categoryLabel}
        ledgers={ledgers}
        onChange={(category) => update({ category })}
      />
      <TagFilter groups={props.tagGroups} selected={values.tags} onChange={(tags) => update({ tags })} />
      <AmountFilter min={values.min} max={values.max} update={update} />
      {values.batch ? (
        <Button variant="secondary" size="sm" onClick={() => update({ batch: null })}>
          One import only · Show all
        </Button>
      ) : null}
      {active ? (
        <Button variant="ghost" size="sm" className="mb-tx-filters__clear" onClick={clear}>
          Clear filters
        </Button>
      ) : null}
    </fieldset>
  );
}

interface SelectFilterProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

function SelectFilter({ label, value, options, onChange }: SelectFilterProps) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <select id={id} className="mb-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Toggle chips; reports the `method` param (csv, in a stable order). */
function MethodChips({ selected, onChange }: { selected: Badge[]; onChange: (method: string) => void }) {
  const toggle = (m: Badge) => {
    const next = selected.includes(m) ? selected.filter((x) => x !== m) : [...selected, m];
    onChange(METHODS.filter((x) => next.includes(x)).join(","));
  };
  return (
    <fieldset className="mb-field">
      <legend className="mb-field__label">Categorization method</legend>
      <div className="mb-tx-chips">
        {METHODS.map((m) => (
          <button
            key={m}
            type="button"
            className="mb-chip"
            aria-pressed={selected.includes(m)}
            onClick={() => toggle(m)}
          >
            {BADGE_LABEL[m]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

interface TagFilterProps {
  groups: TagGroup[];
  selected: string[];
  onChange: (tags: string) => void;
}

/** `any tag`, the one chosen tag's name, or `3 tags`; ids no longer in the list (a deleted tag) aren't counted. */
function tagSummary(groups: TagGroup[], selected: string[]): string {
  const chosen = groups.flatMap((g) => g.tags).filter((t) => selected.includes(t.id));
  if (chosen.length === 0) return "any tag";
  return chosen.length === 1 ? (chosen[0]?.name ?? "1 tag") : `${chosen.length} tags`;
}

/**
 * While `open`, a press anywhere outside `box` closes it. (Focus-out alone can't tell: in Chromium a press on a
 * label's text blurs the toggle with no new focus target, and closing then would swallow the label's click.)
 */
function useCloseOnOutsidePress(box: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  const onClose = useRef(close);
  useEffect(() => {
    onClose.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) onClose.current();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [box, open]);
}

/**
 * Tags: a button that opens a list of the company's tags (by group) to check; rows with any checked tag are shown.
 * Esc closes it and returns to the button; a press outside it, or Tab away from it, closes it. Not shown while the
 * company has no tags (an empty group is no tag) and none is chosen.
 */
function TagFilter({ groups: all, selected, onChange }: TagFilterProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useCloseOnOutsidePress(box, open, () => setOpen(false));
  const groups = all.filter((g) => g.tags.length > 0);
  if (groups.length === 0 && selected.length === 0) return null;
  const summary = tagSummary(groups, selected);
  const toggle = (id: string) =>
    onChange((selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id]).join(","));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: container of the disclosure; Esc and focus-out close it
    <div
      ref={box}
      className="mb-field mb-tx-tag-filter"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
      onBlur={(e) => {
        // Focus moved on to something else (Tab away); a press with no new focus is the outside-press hook's.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <span className="mb-field__label" aria-hidden="true">
        Tags
      </span>
      <button
        ref={button}
        type="button"
        className="mb-select mb-tx-tag-filter__toggle"
        aria-label={`Tags: ${summary}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {summary.charAt(0).toUpperCase() + summary.slice(1)}
      </button>
      {open ? <TagChecklist id={panelId} groups={groups} selected={selected} onToggle={toggle} /> : null}
    </div>
  );
}

interface TagChecklistProps {
  id: string;
  groups: TagGroup[];
  selected: string[];
  onToggle: (id: string) => void;
}

function TagChecklist({ id, groups, selected, onToggle }: TagChecklistProps) {
  return (
    // Focusable (not in the Tab order), so a press on a label's text or a gap keeps focus inside the disclosure
    // rather than moving it to the page's focusable main region, which would close the list.
    <fieldset id={id} className="mb-tx-tag-filter__panel" tabIndex={-1}>
      <legend className="mb-sr-only">Filter by tag</legend>
      {groups.map((g) => (
        <fieldset key={g.id} className="mb-tx-tag-filter__group">
          <legend className="mb-field__label">{g.name}</legend>
          {g.tags.map((t) => (
            <label key={t.id} className="mb-settings__check">
              <input type="checkbox" checked={selected.includes(t.id)} onChange={() => onToggle(t.id)} />
              {t.enabled ? t.name : `${t.name} (disabled)`}
            </label>
          ))}
        </fieldset>
      ))}
    </fieldset>
  );
}

function AmountFilter(props: { min: string; max: string; update: (patch: FilterPatch) => void }) {
  return (
    <fieldset className="mb-field">
      <legend className="mb-field__label">Amount</legend>
      <div className="mb-tx-range">
        <TypedFilter
          label="Minimum amount"
          placeholder="Min"
          value={props.min}
          amount
          onCommit={(min) => props.update({ min })}
        />
        <TypedFilter
          label="Maximum amount"
          placeholder="Max"
          value={props.max}
          amount
          onCommit={(max) => props.update({ max })}
        />
      </div>
    </fieldset>
  );
}

interface CategoryFilterProps {
  value: string | null;
  label: string | undefined;
  ledgers: LedgerNode[];
  onChange: (id: string | null) => void;
}

function CategoryFilter(props: CategoryFilterProps) {
  return (
    <div className="mb-tx-category-filter">
      <LedgerPicker
        label="Category"
        ledgers={props.ledgers}
        value={props.value}
        selectedLabel={props.label}
        onChange={props.onChange}
        placeholder="Any category"
      />
      <HelpTerm id="category" />
      {props.value ? (
        <button
          type="button"
          className="mb-icon-button mb-tx-category-filter__clear"
          aria-label="Clear category filter"
          onClick={() => props.onChange(null)}
        >
          <Icon name="close" size={14} />
        </button>
      ) : null}
    </div>
  );
}

interface TypedFilterProps {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  type?: "search" | "text";
  /** Validates the text as an amount (dollars, up to two decimals). */
  amount?: boolean;
}

/** A text filter that writes to the URL 250ms after typing stops (and at once on Enter). */
function TypedFilter({ label, value, onCommit, placeholder, type = "text", amount = false }: TypedFilterProps) {
  const id = useId();
  const [text, setText] = useState(value);
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });
  useEffect(() => setText(value), [value]);
  const invalid = amount && text.trim() !== "" && parseDecimalCents(text) === null;
  useEffect(() => {
    if (text === value || invalid) return;
    const timer = setTimeout(() => commit.current(text), 250);
    return () => clearTimeout(timer);
  }, [text, value, invalid]);
  return (
    <div className={amount ? "mb-tx-amount" : "mb-tx-search"}>
      <label htmlFor={id} className="mb-sr-only">
        {label}
      </label>
      <input
        id={id}
        className="mb-input"
        type={type}
        inputMode={amount ? "decimal" : undefined}
        placeholder={placeholder}
        value={text}
        aria-invalid={invalid || undefined}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !invalid) onCommit(text);
        }}
      />
    </div>
  );
}
