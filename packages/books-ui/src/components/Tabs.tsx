import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";

export interface TabItem {
  id: string;
  label: string;
  /** Optional count shown after the label, e.g. "12". */
  count?: number;
  content?: ReactNode;
}

export interface TabsProps {
  /** Accessible name of the tab list. */
  label: string;
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
}

/** WAI-ARIA tabs with roving focus: Left/Right/Home/End move and select. */
export function Tabs({ label, tabs, value, onChange }: TabsProps) {
  const base = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const selected = tabs.find((t) => t.id === value) ?? tabs[0];

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((t) => t.id === selected?.id);
    const nextIndex = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (nextIndex === undefined) return;
    e.preventDefault();
    const next = tabs[(nextIndex + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(`${base}-tab-${next.id}`)}`)?.focus();
  };

  return (
    <div className="mb-tabs">
      <div ref={listRef} role="tablist" aria-label={label} className="mb-tabs__list" onKeyDown={onKeyDown}>
        {tabs.map((t) => {
          const isSelected = t.id === selected?.id;
          return (
            <button
              key={t.id}
              id={`${base}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={t.content === undefined ? undefined : `${base}-panel-${t.id}`}
              tabIndex={isSelected ? 0 : -1}
              className="mb-tabs__tab"
              onClick={() => onChange(t.id)}
            >
              {t.label}
              {t.count === undefined ? null : <span className="mb-tabs__count">{t.count}</span>}
            </button>
          );
        })}
      </div>
      {selected?.content === undefined ? null : (
        <div
          id={`${base}-panel-${selected.id}`}
          role="tabpanel"
          aria-labelledby={`${base}-tab-${selected.id}`}
          className="mb-tabs__panel"
        >
          {selected.content}
        </div>
      )}
    </div>
  );
}
