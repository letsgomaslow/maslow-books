import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { glossaryEntry } from "../help/glossary";
import { MeaningText } from "../help/MeaningText";

/**
 * A "?" button beside a glossary word. It opens a navy popover (spec §8.15): the word, its meaning, what the owner's
 * accountant may call it (when the glossary says), and a link to its Help entry (`/help#words-{id}`). Enter or Space opens it; Esc closes it and returns focus to the button, and so does a click
 * or Tab outside. A word whose meaning names a tax year (1099) says the `year` given, else the tax year pages open on.
 * Esc is heard here first and stopped, so a dialog or the menu panel around it stays open. It fades and scales in from
 * the "?" (spec §6 #4) and hides at once.
 */
export function HelpTerm({ id, year }: { id: string; year?: number }) {
  const entry = glossaryEntry(id);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!open || !wrap) return;
    // Native listeners: React's run after an enclosing dialog's or panel's own Esc listener has already closed it.
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onOutside = (e: Event): void => {
      if (e.target instanceof Node && !wrap.contains(e.target)) setOpen(false);
    };
    const onFocusOut = (e: FocusEvent): void => {
      if (e.relatedTarget instanceof Node && !wrap.contains(e.relatedTarget)) setOpen(false);
    };
    wrap.addEventListener("keydown", onKeyDown);
    wrap.addEventListener("focusout", onFocusOut);
    document.addEventListener("mousedown", onOutside);
    return () => {
      wrap.removeEventListener("keydown", onKeyDown);
      wrap.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [open]);
  return (
    <span className="mb-help-term" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="mb-help-term__button"
        aria-label={`What does ${entry.term} mean?`}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((o) => !o)}
      >
        ?
      </button>
      <span
        id={popoverId}
        className="mb-help-term__popover"
        role="note"
        aria-label={entry.term}
        hidden={!open}
        data-state={open ? "open" : undefined}
      >
        {open ? (
          <>
            <strong className="mb-help-term__term">{entry.term}</strong>
            <span className="mb-help-term__meaning">
              <MeaningText entry={entry} year={year} />
            </span>
            {entry.cpaWord ? (
              <span className="mb-help-term__cpa">{`Your accountant may say: ${entry.cpaWord}`}</span>
            ) : null}
            <Link to={`/help#words-${entry.id}`} onClick={() => setOpen(false)}>
              More in Help
            </Link>
          </>
        ) : null}
      </span>
    </span>
  );
}
