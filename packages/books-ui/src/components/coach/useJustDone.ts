import { useState } from "react";

export interface DoneEntry {
  /** A stable key for the item (its own name), or its position when it has none. */
  key: string;
  done: boolean;
}

const sameDone = (a: Map<string, boolean>, b: Map<string, boolean>): boolean =>
  a.size === b.size && [...a].every(([key, done]) => b.get(key) === done);

/**
 * The keys of items that changed to done since the last change (spec §6 #9, §10a.9): not on first render, and not for
 * an item that was already done. The set stays until the next change in any item's state.
 */
export function useJustDone(entries: DoneEntry[]): ReadonlySet<string> {
  const now = new Map(entries.map((e) => [e.key, e.done]));
  const [seen, setSeen] = useState(now);
  const [justDone, setJustDone] = useState<ReadonlySet<string>>(new Set());
  if (!sameDone(seen, now)) {
    // Adjusted during render, so the render that shows the new state already carries the flag.
    setSeen(now);
    setJustDone(new Set([...now].filter(([key, done]) => done && seen.get(key) === false).map(([key]) => key)));
  }
  return justDone;
}
