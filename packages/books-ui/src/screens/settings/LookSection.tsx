import { useId } from "react";
import { type BooksStyle, setBooksStyle, useBooksStyle } from "../../components/shell/style";
import { Section } from "./Section";

const CHOICES: { style: BooksStyle; label: string; line: string }[] = [
  { style: "coach", label: "Coach", line: "Coach: plain words and guided steps, for business owners" },
  { style: "classic", label: "Classic", line: "Classic: sidebar and accounting names, for accountants and CPA firms" },
];

/**
 * Settings › Look: Coach or Classic. A browser setting, not a books change, so it is there for every business
 * (the mirror and the demo too) and applies at once, with no Save.
 */
export function LookSection() {
  const current = useBooksStyle();
  const baseId = useId();
  return (
    <Section title="Look" id="look">
      <fieldset>
        <legend className="mb-sr-only">Look</legend>
        {CHOICES.map(({ style, label, line }) => {
          const lineId = `${baseId}-${style}`;
          return (
            <div key={style}>
              <label>
                <input
                  type="radio"
                  name="books-style"
                  value={style}
                  checked={current === style}
                  aria-describedby={lineId}
                  onChange={() => setBooksStyle(style)}
                />{" "}
                {label}
              </label>
              <p id={lineId} className="mb-settings__text">
                {line}
              </p>
            </div>
          );
        })}
      </fieldset>
    </Section>
  );
}
