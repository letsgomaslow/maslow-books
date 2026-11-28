import type { ReactNode } from "react";
import { Term } from "./Term";

export type CoachChecklistState = "done" | "needsYou" | "notYet";

export interface CoachChecklistItem {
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

/** A list with a round tick per item; the state is a mark and a word, never colour alone (spec §8.8). */
export function Checklist({ items }: { items: CoachChecklistItem[] }) {
  return (
    <ul className="mb-checklist">
      {items.map((item, index) => {
        const tick = TICKS[item.state];
        return (
          // Items are positional and never reordered.
          // biome-ignore lint/suspicious/noArrayIndexKey: static, ordered list
          <li key={index} className="mb-checklist__item">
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
