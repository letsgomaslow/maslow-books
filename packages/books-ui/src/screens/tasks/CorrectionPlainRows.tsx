import type { LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { LedgerPicker } from "../../components/LedgerPicker";
import { formatCents, parseDecimalCents } from "../../format/money";
import type { DraftLine } from "./CorrectionDialog";

export interface CorrectionPlainRowsProps {
  lines: DraftLine[];
  /** Accounting view changed the draft: its lines are what gets saved, so the rows show that instead of pickers. */
  edited: boolean;
  ledgers: LedgerNode[];
  onPick: (key: string, ledgerId: string) => void;
  /** Back to the draft as first made, with no categories picked. */
  onReset: () => void;
}

/** "Move $45.00 from Office supplies to": the line's amount, as drafted, and where it moves from. */
const moveLabel = (line: DraftLine): string =>
  `Move $${formatCents(parseDecimalCents(line.amount) ?? 0n)} from ${line.forName} to`;

/**
 * The pick-a-category form (owner decision 7): one row per category line of the locked entry. A pick sets the
 * category of that line's `-correct` half; the reversed half and the amounts stay as drafted.
 */
export function CorrectionPlainRows(props: CorrectionPlainRowsProps) {
  const moves = props.lines.filter((l) => l.fixedLabel === null);
  return (
    <div className="mb-correction__moves">
      <ul className="mb-correction__move-list">
        {moves.map((l) => (
          <li key={l.key} className="mb-correction__move">
            {props.edited ? (
              <p>
                {moveLabel(l)} <em className="mb-muted">Edited in Accounting view</em>
              </p>
            ) : (
              <LedgerPicker
                label={moveLabel(l)}
                ledgers={props.ledgers}
                value={l.ledgerId}
                onChange={(ledgerId) => props.onPick(l.key, ledgerId)}
                placeholder="Choose a category"
              />
            )}
          </li>
        ))}
      </ul>
      {props.edited ? (
        <Button size="sm" onClick={props.onReset}>
          Reset
        </Button>
      ) : null}
    </div>
  );
}
