import { type FormEvent, useEffect, useId, useState } from "react";
import { useCreateRule, useRuleSuggestion } from "../../api/hooks";
import type { ShadowRow } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";

interface Side {
  key: "ours" | "mercury";
  label: string;
  ledgerId: string;
}

/** The ledger each side would make the rule use (Mercury's first when it is in the working chart). */
function sidesOf(row: ShadowRow): Side[] {
  const sides: Side[] = [];
  const mercury = row.mercury.ledgers[0];
  if (mercury?.ledgerId)
    sides.push({ key: "mercury", label: `Mercury's: ${mercury.name}`, ledgerId: mercury.ledgerId });
  const ours = row.ours.ledgers[0];
  if (ours && row.ours.source !== "uncategorized")
    sides.push({ key: "ours", label: `Ours: ${ours.name}`, ledgerId: ours.ledgerId });
  return sides;
}

function TextField(props: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {props.label}
      </label>
      <input
        id={id}
        className="mb-input"
        value={props.value}
        data-autofocus={props.autoFocus ? true : undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * "Make a rule" from a compared transaction: name, "description contains" and the chosen side's ledger, prefilled from
 * the entry's rule suggestion; saved through `POST /rules`.
 */
/** The rule being written: name and words prefilled from the entry's suggestion once it loads. */
function useRuleDraft(row: ShadowRow) {
  const suggested = useRuleSuggestion(row.entryId).data?.suggested;
  const [name, setName] = useState("");
  const [contains, setContains] = useState("");
  useEffect(() => {
    if (!suggested) return;
    setName(suggested.name);
    setContains(suggested.match.descriptionContains[0] ?? "");
  }, [suggested]);
  return { name, setName, contains, setContains };
}

export function MakeRuleDialog({ row, onClose }: { row: ShadowRow; onClose: () => void }) {
  const create = useCreateRule();
  const toast = useToast();
  const formId = useId();
  const sides = sidesOf(row);
  const { name, setName, contains, setContains } = useRuleDraft(row);
  const [side, setSide] = useState<Side["key"] | null>(sides[0]?.key ?? null);
  const ledgerId = sides.find((s) => s.key === side)?.ledgerId ?? null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ledgerId || name.trim() === "" || contains.trim() === "") return;
    const input = { name: name.trim(), match: { descriptionContains: [contains.trim()] }, ledgerId };
    const saved = await create.mutateAsync(input).catch(() => null);
    if (!saved) return;
    toast.show(`Rule saved: ${input.name}`, { tone: "success" });
    onClose();
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" type="submit" form={formId} disabled={create.isPending || !ledgerId}>
        {create.isPending ? "Saving…" : "Save rule"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="sm" title="Make a rule" footer={footer}>
      <form id={formId} onSubmit={(e) => void submit(e)}>
        <TextField label="Rule name" value={name} onChange={setName} autoFocus />
        <TextField label="Description contains" value={contains} onChange={setContains} />
        <fieldset className="mb-field">
          <legend className="mb-field__label">Categorize as</legend>
          {sides.map((s) => (
            <label key={s.key} className="mb-settings__check">
              <input type="radio" name={`${formId}-side`} checked={side === s.key} onChange={() => setSide(s.key)} />
              {s.label}
            </label>
          ))}
        </fieldset>
        <ErrorAlert message={create.error ? `Could not save the rule: ${create.error.message}` : null} />
      </form>
    </Dialog>
  );
}
