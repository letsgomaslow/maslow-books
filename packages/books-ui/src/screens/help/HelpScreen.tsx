import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { PageHeader } from "../../components/shell/PageHeader";
import { useHashTarget } from "../../components/useHashTarget";
import { GLOSSARY, type GlossaryEntry } from "../../help/glossary";
import { MeaningText, useNecThreshold } from "../../help/MeaningText";

const SUBTITLE = "How Maslow Books works, in plain words.";

const CONTENTS = [
  { id: "each-month", title: "What do I do each month?" },
  { id: "tax-time", title: "At tax time" },
  { id: "words", title: "Words we use" },
  { id: "something-wrong", title: "If something looks wrong" },
];

const EACH_MONTH = [
  "Open Maslow Books. It syncs with your bank on its own and sorts new transactions into categories.",
  "On Questions, approve what's waiting for your OK, and change any category that looks wrong. The app remembers.",
  "Fix anything listed under Needs you.",
  "When the month matches the bank and nothing is left to fix, lock it (Questions → Wrap up a month).",
];

const WRONG: { lead: string; text: string }[] = [
  {
    lead: "Your books don't match the bank.",
    text: "Open Check against the bank: it's the first step of Wrap up (on Questions), and it's on Money → Accounts too. It shows the month and the difference. A difference that's the same every month usually means a starting balance is missing; the page offers the fix.",
  },
  {
    lead: "A transaction is in the wrong category.",
    text: "Open it and pick another. If it's in a locked month, use Fix in a later month.",
  },
  { lead: "A sync failed.", text: "The message says what happened and has the button to fix it." },
  {
    lead: 'Something is stuck on "Loading".',
    text: "Maslow Books may have stopped. Start it again, then press Try again.",
  },
];

function Section({ id, children }: { id: string; children: ReactNode }) {
  const title = CONTENTS.find((c) => c.id === id)?.title;
  return (
    <section id={id} className="mb-help__section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="mb-help__heading" tabIndex={-1}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function TaxTime() {
  const { threshold, year } = useNecThreshold();
  return (
    <Section id="tax-time">
      <ol className="mb-help__steps">
        <li>Open Send to your accountant. It lists what's done and what's left for the year.</li>
        <li>{`Check 1099 contractors: anyone you paid ${threshold} or more for work may need a 1099.`}</li>
        <li>Download the package and email it to your tax professional.</li>
        <li>
          {`When your return is filed, mark it in Settings → Taxes (Return filed for ${year}). After that, changes to that year go in as a Fix in a later month.`}
        </li>
      </ol>
    </Section>
  );
}

/** The CPA's word sits in `data-cpa-word`, so the plain-words guard skips it. */
function Word({ entry }: { entry: GlossaryEntry }) {
  return (
    <li id={`words-${entry.id}`} className="mb-help__word">
      <h3 className="mb-help__term" tabIndex={-1}>
        {entry.term}
      </h3>{" "}
      <span>
        <MeaningText entry={entry} />.
      </span>
      {entry.cpaWord ? (
        <>
          {" "}
          Your CPA may call this: <span data-cpa-word>{entry.cpaWord}</span>.
        </>
      ) : null}
    </li>
  );
}

/** Help (`/help`): what to do each month and at tax time, every glossary word, and what to do when something looks wrong. */
export function HelpScreen() {
  // `/help#words-category` (a "?" popover's link) lands on that word.
  useHashTarget(useLocation().hash.slice(1), true);
  return (
    <div className="mb-help">
      <PageHeader title="Help" subtitle={SUBTITLE} />
      <nav aria-label="On this page">
        <ul className="mb-help__contents">
          {CONTENTS.map((c) => (
            <li key={c.id}>
              <Link to={`#${c.id}`}>{c.title}</Link>
            </li>
          ))}
        </ul>
      </nav>
      <Section id="each-month">
        <ol className="mb-help__steps">
          {EACH_MONTH.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Section>
      <TaxTime />
      <Section id="words">
        <ul className="mb-help__list">
          {GLOSSARY.map((entry) => (
            <Word key={entry.id} entry={entry} />
          ))}
        </ul>
      </Section>
      <Section id="something-wrong">
        <ul className="mb-help__list">
          {WRONG.map((w) => (
            <li key={w.lead}>
              <strong>{w.lead}</strong> {w.text}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
