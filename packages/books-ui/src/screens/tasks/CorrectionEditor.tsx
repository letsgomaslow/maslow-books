import type { LedgerNode } from "../../api/types";
import { LedgerPicker } from "../../components/LedgerPicker";
import { formatCents, parseDecimalCents } from "../../format/money";
import { AccountingView } from "../transactions/EntryPanel";
import type { DraftLine, DraftTotals } from "./CorrectionDialog";

const abs = (v: bigint): bigint => (v < 0n ? -v : v);

export interface CorrectionEditorProps {
  lines: DraftLine[];
  sums: DraftTotals;
  ledgers: LedgerNode[];
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  /** The disclosure closed (owner decision 7: an unchanged draft goes back to the plain rows). */
  onClosed: () => void;
}

/**
 * The "Fix in a later month" draft as debits and credits, amounts editable, inside the closed "Accounting view"
 * disclosure (spec §5.3): the CPA's words stay in there. A change here is what gets saved.
 */
export function CorrectionEditor(props: CorrectionEditorProps) {
  return (
    <AccountingView onToggle={(open) => (open ? undefined : props.onClosed())}>
      <CorrectionLines lines={props.lines} ledgers={props.ledgers} onChange={props.onChange} />
      <Balance {...props.sums} />
    </AccountingView>
  );
}

function CorrectionLines(props: {
  lines: DraftLine[];
  ledgers: LedgerNode[];
  onChange: (key: string, patch: Partial<DraftLine>) => void;
}) {
  return (
    <table className="mb-correction">
      <thead>
        <tr>
          <th scope="col">Ledger account</th>
          <th scope="col" className="mb-num">
            Debit
          </th>
          <th scope="col" className="mb-num">
            Credit
          </th>
        </tr>
      </thead>
      <tbody>
        {props.lines.map((l) => (
          <tr key={l.key}>
            <td>
              {l.fixedLabel ?? (
                <LedgerPicker
                  label={`Correct ledger for ${l.forName}`}
                  hideLabel
                  ledgers={props.ledgers}
                  value={l.ledgerId}
                  onChange={(ledgerId) => props.onChange(l.key, { ledgerId })}
                  placeholder="Choose the correct ledger"
                />
              )}
            </td>
            {(["debit", "credit"] as const).map((side) => (
              <td key={side} className="mb-num">
                {l.side === side ? (
                  <AmountInput line={l} onChange={(amount) => props.onChange(l.key, { amount })} />
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AmountInput({ line, onChange }: { line: DraftLine; onChange: (amount: string) => void }) {
  const cents = parseDecimalCents(line.amount);
  const side = line.side === "debit" ? "Debit" : "Credit";
  const target = line.fixedLabel === null ? `correct ledger for ${line.forName}` : line.forName;
  return (
    <input
      className="mb-input mb-num mb-correction__amount"
      inputMode="decimal"
      aria-label={`${side} to ${target}`}
      aria-invalid={cents === null || cents <= 0n ? true : undefined}
      value={line.amount}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function Balance({ debit, credit, valid }: DraftTotals) {
  const status = !valid
    ? "Enter a positive amount on every line"
    : debit === credit
      ? "Balanced"
      : `Out of balance by ${formatCents(abs(debit - credit))}`;
  return (
    <div className="mb-correction__balance">
      <span className="mb-num">{`Debits ${formatCents(debit)} · Credits ${formatCents(credit)}`}</span>
      <span
        className="mb-correction__status"
        aria-live="polite"
        data-balanced={valid && debit === credit ? "" : undefined}
      >
        {status}
      </span>
    </div>
  );
}
