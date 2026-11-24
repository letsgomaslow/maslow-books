/**
 * The tax disclaimer, verbatim as the API sends it, shown wherever tax lines appear; with the caveat ("Based on the
 * 2025 form; confirm against the final") when the year's own form isn't in the catalog yet.
 */
export function Disclaimer({ text, caveat }: { text: string; caveat: string | null }) {
  return (
    <div className="mb-tax-note" role="note">
      <p className="mb-tax-note__text">{text}</p>
      {caveat ? <p className="mb-tax-note__caveat">{caveat}</p> : null}
    </div>
  );
}
