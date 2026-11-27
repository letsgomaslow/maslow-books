// Finds retired words in owner text (spec §5.12). Plain TypeScript with no DOM or React: books-core's guard test
// imports this file by relative path.
import { GLOSSARY } from "./glossary.ts";

/**
 * Retired words with no glossary entry of their own: gone from owner screens, with nothing new in their place
 * (already retired in Wave 1, or reworded case by case).
 */
const RETIRED_WITHOUT_ENTRY = [
  "mirror",
  "mirrors",
  "card sign",
  "statement check",
  "statement checks",
  "pull again",
  "taxes filed through",
];

/** Matched in capitals only: "tin" is an everyday word. */
const CAPITALS_ONLY: Record<string, RegExp> = { tin: /\bTIN\b/g, tins: /\bTINs\b/g };

/** Every retired word, lower-cased, longest first (so a phrase wins over a word inside it). */
export const RETIRED_WORDS: readonly string[] = [
  ...GLOSSARY.flatMap((e) => e.retired ?? []),
  ...RETIRED_WITHOUT_ENTRY,
].sort((a, b) => b.length - a.length);

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase's words may be split by any run of spaces, line breaks or non-breaking spaces. */
const pattern = (word: string): string => word.split(" ").map(escapeRegExp).join("\\s+");

const ANY_CASE = new RegExp(
  `\\b(?:${RETIRED_WORDS.filter((w) => !(w in CAPITALS_ONLY))
    .map(pattern)
    .join("|")})\\b`,
  "gi",
);

/** "Credit card" and "debit card" are everyday words, not accounting ones. */
const CARDS = /\b(?:credit|debit)\s+cards?\b/gi;

/** Each retired word in `text`, once, in the order it first appears, as it is written in the list. */
export function findRetiredWords(text: string): string[] {
  const plain = text.replace(CARDS, " ");
  const hits: { at: number; word: string }[] = [];
  for (const m of plain.matchAll(ANY_CASE)) hits.push({ at: m.index, word: m[0].toLowerCase().replace(/\s+/g, " ") });
  for (const [word, re] of Object.entries(CAPITALS_ONLY)) {
    for (const m of plain.matchAll(re)) hits.push({ at: m.index, word });
  }
  hits.sort((a, b) => a.at - b.at);
  return [...new Set(hits.map((h) => h.word))];
}
