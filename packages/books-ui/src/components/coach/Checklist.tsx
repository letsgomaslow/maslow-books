import { type ReactNode, useState } from "react";
import { Term } from "./Term";

export type CoachChecklistState = "done" | "needsYou" | "notYet";

export interface CoachChecklistItem {
  /** A stable key (the item's own name); without it the item's position stands in. */
  id?: string;
  state: CoachChecklistState;
  title: ReactNode;
  detail?: ReactNode;
  term?: string;
}

const TICKS: Record<CoachChecklistState, { mark: string; word: string }> = {
  done: { mark: "✓", word: "Done" },
  needsYou: { mark: "!", word: "Needs you" },
  notYet: { mark: "…", word: "Not yet" },
};

const keyOf = (item: CoachChecklistItem, index: number): string => item.id ?? `#${index}`;

const statesOf = (items: CoachChecklistItem[]): Map<string, CoachChecklistState> =>
  new Map(items.map((item, index) => [keyOf(item, index), item.state]));

/** The keys of items that were something else before and are done now. */
function newlyDone(before: Map<string, CoachChecklistState>, after: Map<string, CoachChecklistState>): Set<string> {
  const keys = new Set<string>();
  for (const [key, state] of after) {
    const was = before.get(key);
    if (state === "done" && was !== undefined && was !== "done") keys.add(key);
  }
  return keys;
}

const sameStates = (a: Map<string, CoachChecklistState>, b: Map<string, CoachChecklistState>): boolean =>
  a.size === b.size && [...a].every(([key, state]) => b.get(key) === state);

/**
 * A list with a round tick per item; the state is a mark and a word, never colour alone (spec §8.8). An item that
 * changes to done after the first render gets `data-just-done`, which fills its tick (spec §6 #9, §10a.9).
 */
export function Checklist({ items }: { items: CoachChecklistItem[] }) {
  const states = statesOf(items);
  const [seen, setSeen] = useState(states);
  const [justDone, setJustDone] = useState<ReadonlySet<string>>(new Set());
  if (!sameStates(seen, states)) {
    // Adjusted during render, so the render that shows the new state already carries the flag.
    setSeen(states);
    setJustDone(newlyDone(seen, states));
  }
  return (
    <ul className="mb-checklist">
      {items.map((item, index) => {
        const tick = TICKS[item.state];
        const key = keyOf(item, index);
        return (
          // Items are positional and never reordered.
          // biome-ignore lint/suspicious/noArrayIndexKey: static, ordered list
          <li key={index} className="mb-checklist__item" data-just-done={justDone.has(key) ? "" : undefined}>
            <span className={`mb-tick mb-tick--${item.state}`}>
              <span aria-hidden="true">{tick.mark}</span>
              <span className="mb-sr-only">{tick.word}</span>
            </span>
            <span className="mb-checklist__text">
              <span className="mb-checklist__title">{item.title}</span>
              {item.detail ? <span className="mb-checklist__detail">{item.detail}</span> : null}
              {item.term ? <Term>{item.term}</Term> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
