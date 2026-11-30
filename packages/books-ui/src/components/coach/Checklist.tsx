import type { ReactNode } from "react";
import { Term } from "./Term";
import { useJustDone } from "./useJustDone";

export type CoachChecklistState = "done" | "needsYou" | "notYet";

export interface CoachChecklistItem {
  /** A stable key (the item's own name); without it the item's position stands in. */
  id?: string;
  state: CoachChecklistState;
  title: ReactNode;
  detail?: ReactNode;
  term?: string;
  /** Controls for the item (e.g. Tax money's "Mark paid"), after its text; they wrap under it on a narrow screen. */
  actions?: ReactNode;
}

const TICKS: Record<CoachChecklistState, { mark: string; word: string }> = {
  done: { mark: "✓", word: "Done" },
  needsYou: { mark: "!", word: "Needs you" },
  notYet: { mark: "…", word: "Not yet" },
};

const keyOf = (item: CoachChecklistItem, index: number): string => item.id ?? `#${index}`;

/**
 * A list with a round tick per item; the state is a mark and a word, never colour alone (spec §8.8). An item that
 * changes to done after the first render gets `data-just-done`, which fills its tick (spec §6 #9, §10a.9).
 */
export function Checklist({ items }: { items: CoachChecklistItem[] }) {
  const justDone = useJustDone(items.map((item, index) => ({ key: keyOf(item, index), done: item.state === "done" })));
  return (
    <ul className="mb-checklist">
      {items.map((item, index) => {
        const tick = TICKS[item.state];
        const key = keyOf(item, index);
        return (
          <li
            key={key}
            className="mb-checklist__item"
            data-state={item.state}
            data-just-done={justDone.has(key) ? "" : undefined}
          >
            <span className={`mb-tick mb-tick--${item.state}`}>
              <span aria-hidden="true">{tick.mark}</span>
              <span className="mb-sr-only">{tick.word}</span>
            </span>
            <span className="mb-checklist__text">
              <span className="mb-checklist__title">{item.title}</span>
              {item.detail ? <span className="mb-checklist__detail">{item.detail}</span> : null}
              {item.term ? <Term>{item.term}</Term> : null}
            </span>
            {item.actions ? <div className="mb-checklist__actions">{item.actions}</div> : null}
          </li>
        );
      })}
    </ul>
  );
}
