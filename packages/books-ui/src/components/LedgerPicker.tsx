import { type KeyboardEvent, useId, useMemo, useState } from "react";
import type { LedgerNode, LedgerType } from "../api/types";

const TYPE_ORDER: { type: LedgerType; label: string; plain: string }[] = [
  { type: "asset", label: "Asset", plain: "What you own" },
  { type: "liability", label: "Liability", plain: "Money you owe" },
  { type: "equity", label: "Equity", plain: "Owner money" },
  { type: "revenue", label: "Revenue", plain: "Income" },
  { type: "expense", label: "Expense", plain: "Expenses" },
];
const PLAIN_TYPE = Object.fromEntries(TYPE_ORDER.map((g) => [g.type, g.plain])) as Record<LedgerType, string>;

interface Item {
  id: string;
  code: string;
  name: string;
  type: LedgerType;
  depth: number;
  /** What the owner reads: the name, plus the type when another category shares it, plus the code if they still clash. */
  label: string;
}

/** Depth-first, skipping archived ledgers (their active children stay, one level up). */
function flatten(nodes: LedgerNode[], depth = 0, out: Item[] = []): Item[] {
  for (const n of nodes) {
    if (!n.archived) out.push({ id: n.id, code: n.sortCode, name: n.name, type: n.type, depth, label: n.name });
    flatten(n.children, n.archived ? depth : depth + 1, out);
  }
  return out;
}

/**
 * Owner labels (spec §5.3): the name alone; when two categories share a name, "name · type in plain words"; when
 * name and type both clash, the code too. Counted over every offered category, so a label doesn't change while the
 * owner types.
 */
function withPlainLabels(items: Item[]): Item[] {
  const count = (key: (i: Item) => string) => {
    const seen = new Map<string, number>();
    for (const i of items) seen.set(key(i), (seen.get(key(i)) ?? 0) + 1);
    return (i: Item) => seen.get(key(i)) ?? 0;
  };
  const sameName = count((i) => i.name.trim().toLowerCase());
  const sameNameAndType = count((i) => `${i.type}|${i.name.trim().toLowerCase()}`);
  return items.map((i) => {
    if (sameName(i) < 2) return i;
    const typed = `${i.name} · ${PLAIN_TYPE[i.type]}`;
    return { ...i, label: sameNameAndType(i) < 2 ? typed : `${typed} · ${i.code}` };
  });
}

/**
 * Owner labels for categories shown outside a picker (the Tax summary), by ledger id: the same rule as the pickers,
 * counted over the whole chart.
 */
export function plainLedgerLabels(chart: LedgerNode[]): ReadonlyMap<string, string> {
  return new Map(withPlainLabels(flatten(chart)).map((i) => [i.id, i.label]));
}

const matches = (item: Item, q: string, showCodes: boolean): boolean =>
  item.name.toLowerCase().includes(q) || (showCodes && item.code.toLowerCase().startsWith(q));

/**
 * The search text when the user types into the closed field, which shows the selected ledger's label:
 * the label is stripped when the keystroke landed before or after it (caret at either end); otherwise the
 * keystroke replaced a selection (Tab selects the whole field), so the new value is exactly what was typed.
 * An empty value (selection cleared) searches for everything.
 */
function typedOver(label: string, value: string): string {
  if (label && value.startsWith(label)) return value.slice(label.length);
  if (label && value.endsWith(label)) return value.slice(0, value.length - label.length);
  return value;
}

/**
 * The chart without the ledgers in `ids` (their children stay, one level up): a picker that must not offer an account
 * the money moved through (final review A I3).
 */
export function withoutLedgers(nodes: LedgerNode[], ids: readonly (string | null)[]): LedgerNode[] {
  if (ids.length === 0) return nodes;
  return nodes.flatMap((n) => {
    const children = withoutLedgers(n.children, ids);
    return ids.includes(n.id) ? children : [{ ...n, children }];
  });
}

export const ledgerLabel = (item: { sortCode: string; name: string }): string => `${item.sortCode} ${item.name}`;

export interface LedgerPickerProps {
  label: string;
  /** The chart of accounts (tree from `useLedgers`). Archived ledgers are never offered. */
  ledgers: LedgerNode[];
  value: string | null;
  onChange: (ledgerId: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Visually hide the label (it stays the accessible name), e.g. inside a grid cell. */
  hideLabel?: boolean;
  /** Start with the option list open (e.g. a picker that pops up from a grid cell). */
  defaultOpen?: boolean;
  /**
   * Shown for `value` when it is not among the offered ledgers (an archived ledger), e.g. `60900 Old
   * Software` from the entry line, so a selected-but-archived ledger never shows as blank.
   */
  selectedLabel?: string;
  /**
   * The accountant's picker: codes beside names, search by code, and the accounting type headings. Owner pickers
   * leave it off (spec §5.3: no codes in pickers).
   */
  showCodes?: boolean;
}

/** Combobox over the chart of accounts: typeahead on name (and code, for the accountant), grouped Asset → Expense. */
export function LedgerPicker(props: LedgerPickerProps) {
  const { label, ledgers, value, onChange, disabled, hideLabel, showCodes = false } = props;
  const placeholder = props.placeholder ?? (showCodes ? "Search code or name" : "Search categories");
  const base = useId();
  const items = useMemo(() => (showCodes ? flatten(ledgers) : withPlainLabels(flatten(ledgers))), [ledgers, showCodes]);
  const [open, setOpen] = useState(props.defaultOpen === true);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const hits = q ? items.filter((i) => matches(i, q, showCodes)) : items;
    return TYPE_ORDER.flatMap((g) => hits.filter((i) => i.type === g.type));
  }, [items, q, showCodes]);
  const selected = items.find((i) => i.id === value);
  const fallback = value ? (props.selectedLabel ?? "") : "";
  const selectedText = selected
    ? showCodes
      ? ledgerLabel({ sortCode: selected.code, name: selected.name })
      : selected.label
    : fallback;
  const optionId = (i: number) => `${base}-opt-${i}`;

  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const choose = (item: Item | undefined) => {
    if (!item) return;
    onChange(item.id);
    close();
  };
  const openList = () => {
    setOpen(true);
    setActive(0);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      if (!open) return openList();
      setActive((a) => Math.min(Math.max(a + step, 0), Math.max(filtered.length - 1, 0)));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      choose(filtered[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  return (
    <div className="mb-field mb-combobox">
      <label htmlFor={`${base}-input`} className={hideLabel ? "mb-sr-only" : "mb-field__label"}>
        {label}
      </label>
      <input
        id={`${base}-input`}
        className="mb-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${base}-listbox`}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? optionId(active) : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={open ? selectedText || placeholder : placeholder}
        value={open ? query : selectedText}
        onChange={(e) => {
          setQuery(open ? e.target.value : typedOver(selectedText, e.target.value));
          setActive(0);
          setOpen(true);
        }}
        onClick={() => !open && openList()}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      {open ? (
        <OptionList
          id={`${base}-listbox`}
          label={label}
          items={filtered}
          active={active}
          value={value}
          showCodes={showCodes}
          optionId={optionId}
          onChoose={choose}
        />
      ) : null}
    </div>
  );
}

interface OptionListProps {
  id: string;
  label: string;
  items: Item[];
  active: number;
  value: string | null;
  showCodes: boolean;
  optionId: (i: number) => string;
  onChoose: (item: Item) => void;
}

function OptionList({ id, label, items, active, value, showCodes, optionId, onChoose }: OptionListProps) {
  if (items.length === 0) {
    return (
      <div id={id} className="mb-combobox__popup">
        <p className="mb-combobox__empty">{showCodes ? "No matching ledger accounts" : "No matching categories"}</p>
      </div>
    );
  }
  // ARIA combobox pattern: focus stays in the input; options are referenced by aria-activedescendant.
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: listbox popup of the combobox pattern
    <ul id={id} role="listbox" aria-label={label} className="mb-combobox__popup">
      {TYPE_ORDER.map((g) => {
        const groupItems = items.map((item, index) => ({ item, index })).filter((x) => x.item.type === g.type);
        if (groupItems.length === 0) return null;
        const headingId = `${id}-${g.type}`;
        return (
          <li key={g.type} role="presentation">
            <div id={headingId} className="mb-combobox__group" role="presentation">
              {showCodes ? g.label : g.plain}
            </div>
            {/* biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox, not a form fieldset */}
            <ul role="group" aria-labelledby={headingId}>
              {groupItems.map(({ item, index }) => (
                // biome-ignore lint/a11y/useFocusableInteractive: options are focused virtually via aria-activedescendant
                <li
                  key={item.id}
                  id={optionId(index)}
                  // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: listbox option (combobox pattern)
                  role="option"
                  aria-selected={item.id === value}
                  data-active={index === active || undefined}
                  className="mb-combobox__option"
                  style={{ paddingInlineStart: 12 + item.depth * 14 }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChoose(item);
                  }}
                >
                  {showCodes ? <span className="mb-combobox__code">{item.code}</span> : null}
                  <span className="mb-combobox__name">{showCodes ? item.name : item.label}</span>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
