import { type FormEvent, useState } from "react";
import { useCreateLedger, useUpdateLedger } from "../../api/hooks";
import type { LedgerNode, LedgerType, LedgerUpdateInput, NormalSide } from "../../api/types";
import { Button } from "../../components/Button";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { ArchiveLedgerButton } from "./ArchiveLedgerButton";
import { LedgerFacts, SelectField, TextField } from "./fields";
import {
  defaultSide,
  findLedger,
  isRequiredLedger,
  LEDGER_TYPES,
  parentOptions,
  SUBTYPES,
  sideLabel,
  subTypeLabel,
  subTypeOptions,
} from "./ledgerOptions";

export const LOCKED_NOTE = "Locked: this account has activity in a closed period";

export interface LedgerFormProps {
  /** The ledger to edit, or null to add one. */
  ledger: LedgerNode | null;
  /** The whole chart (for the parent picker). */
  ledgers: LedgerNode[];
  /** Type of a new ledger (the active tab's). */
  defaultType: LedgerType;
  readOnly: boolean;
  onDone: () => void;
}

interface Draft {
  sortCode: string;
  name: string;
  type: LedgerType;
  subType: string;
  normalSide: NormalSide;
  parentId: string | null;
}

const draftOf = (l: LedgerNode): Draft => ({
  sortCode: l.sortCode,
  name: l.name,
  type: l.type,
  subType: l.subType ?? "",
  normalSide: l.normalSide,
  parentId: l.parentId,
});

const newDraft = (type: LedgerType): Draft => ({
  sortCode: "",
  name: "",
  type,
  subType: SUBTYPES[type][0] ?? "",
  normalSide: defaultSide(type),
  parentId: null,
});

/** Only the fields that changed: an unchanged (possibly null) subtype is never sent, and a parent is set, not cleared. */
function patchOf(original: LedgerNode, d: Draft, parentCode: string | undefined): LedgerUpdateInput {
  const patch: LedgerUpdateInput = {};
  if (d.name.trim() !== original.name) patch.name = d.name.trim();
  if (d.type !== original.type) patch.type = d.type;
  if (d.subType !== (original.subType ?? "")) patch.subType = d.subType;
  if (d.normalSide !== original.normalSide) patch.normalSide = d.normalSide;
  if (d.parentId !== original.parentId && parentCode) patch.parentKey = parentCode;
  return patch;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const codeOf = (e: unknown): string | null =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : null;

/** Saves the draft. A LEDGER_LOCKED refusal puts the structural fields back and locks them (name edits stay). */
function useSaveLedger(props: LedgerFormProps, setDraft: (fn: (d: Draft) => Draft) => void) {
  const create = useCreateLedger();
  const update = useUpdateLedger();
  const toast = useToast();
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (d: Draft) => {
    const { ledger } = props;
    const parentCode = d.parentId ? findLedger(props.ledgers, d.parentId)?.sortCode : undefined;
    setError(null);
    try {
      if (ledger === null) {
        const fields = { sortCode: d.sortCode.trim(), name: d.name.trim(), type: d.type, subType: d.subType };
        await create.mutateAsync({ ...fields, normalSide: d.normalSide, parentKey: parentCode });
      } else {
        const patch = patchOf(ledger, d, parentCode);
        if (Object.keys(patch).length > 0) await update.mutateAsync({ id: ledger.id, input: patch });
      }
    } catch (e) {
      if (codeOf(e) === "LEDGER_LOCKED" && ledger) {
        setLocked(true);
        setDraft((cur) => ({ ...draftOf(ledger), name: cur.name }));
      } else setError(messageOf(e));
      return;
    }
    toast.show(ledger ? "Account saved" : "Account added", { tone: "success" });
    props.onDone();
  };
  return { save, locked, error, setError, pending: create.isPending || update.isPending };
}

/**
 * Why a changed type cannot be saved yet, or null. The engine never clears a stored parent and never re-types
 * sub-accounts, so either would leave a ledger nested under one of another type.
 */
function typeChangeBlocker(ledger: LedgerNode | null, d: Draft): string | null {
  if (!ledger || d.type === ledger.type) return null;
  if (ledger.children.some((c) => !c.archived)) {
    return "An account with sub-accounts keeps its type: move or archive them first.";
  }
  if (ledger.parentId !== null && d.parentId === null) {
    return "Choose a parent of the new type: a parent can be changed but not removed.";
  }
  return null;
}

/**
 * Add or edit one ledger: code (fixed once created), name, type, subtype (by type), normal side and a same-type
 * parent. Structural fields lock when the server answers LEDGER_LOCKED. Archive is offered on non-required ledgers.
 */
export function LedgerForm(props: LedgerFormProps) {
  const { ledger, readOnly } = props;
  const [draft, setDraft] = useState<Draft>(() => (ledger ? draftOf(ledger) : newDraft(props.defaultType)));
  const saver = useSaveLedger(props, setDraft);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setType = (type: LedgerType) =>
    set({ type, subType: SUBTYPES[type][0] ?? "", normalSide: defaultSide(type), parentId: null });
  const blocker = typeChangeBlocker(ledger, draft);
  const filled = draft.name.trim() !== "" && draft.subType !== "" && (ledger !== null || draft.sortCode.trim() !== "");
  const ready = filled && blocker === null;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !saver.pending) void saver.save(draft);
  };
  return (
    <form className="mb-ledger-form" onSubmit={onSubmit} noValidate>
      {saver.locked ? <p className="mb-ledger-form__locked">{LOCKED_NOTE}</p> : null}
      <LedgerFields
        draft={draft}
        ledger={ledger}
        ledgers={props.ledgers}
        disabled={readOnly}
        structureLocked={saver.locked}
        set={set}
        setType={setType}
      />
      {blocker && !readOnly ? <p className="mb-correction__hint">{blocker}</p> : null}
      {ledger ? <LedgerFacts ledger={ledger} /> : null}
      {saver.error ? (
        <p role="alert" className="mb-report__error">
          {saver.error}
        </p>
      ) : null}
      <div className="mb-form-actions">
        {readOnly ? (
          <Button onClick={props.onDone}>Close</Button>
        ) : (
          <>
            {ledger && !isRequiredLedger(ledger) && !ledger.archived ? (
              <ArchiveLedgerButton ledger={ledger} onArchived={props.onDone} onError={saver.setError} />
            ) : null}
            <Button onClick={props.onDone}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!ready || saver.pending}>
              {saver.pending ? "Saving…" : "Save"}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

interface FieldsProps {
  draft: Draft;
  ledger: LedgerNode | null;
  ledgers: LedgerNode[];
  disabled: boolean;
  structureLocked: boolean;
  set: (patch: Partial<Draft>) => void;
  setType: (type: LedgerType) => void;
}

const TYPE_OPTIONS = LEDGER_TYPES.map((t): [string, string] => [t.type, t.label]);
const SIDE_OPTIONS = (["debit", "credit"] as const).map((s): [string, string] => [s, sideLabel(s)]);

function LedgerFields({ draft, ledger, ledgers, disabled, structureLocked, set, setType }: FieldsProps) {
  const structural = disabled || structureLocked;
  const subTypes = subTypeOptions(draft.type, draft.subType).map((s): [string, string] => [s, subTypeLabel(s)]);
  return (
    <div className="mb-ledger-form__fields">
      <TextField
        label="Code"
        value={draft.sortCode}
        disabled={disabled}
        fixed={ledger !== null}
        onChange={(sortCode) => set({ sortCode })}
      />
      <TextField label="Name" value={draft.name} disabled={disabled} onChange={(name) => set({ name })} />
      <SelectField
        label="Type"
        value={draft.type}
        options={TYPE_OPTIONS}
        disabled={structural}
        onChange={(v) => setType(v as LedgerType)}
      />
      <SelectField
        label="Subtype"
        value={draft.subType}
        options={draft.subType === "" ? [["", "Choose a subtype"], ...subTypes] : subTypes}
        disabled={structural}
        onChange={(subType) => set({ subType })}
      />
      <SelectField
        label="Normal side"
        value={draft.normalSide}
        options={SIDE_OPTIONS}
        disabled={structural}
        onChange={(v) => set({ normalSide: v as NormalSide })}
      />
      <ParentField
        ledgers={parentOptions(ledgers, draft.type, ledger?.id ?? null)}
        parent={draft.parentId ? findLedger(ledgers, draft.parentId) : undefined}
        clearable={ledger === null}
        disabled={structural}
        onChange={(parentId) => set({ parentId })}
      />
    </div>
  );
}

interface ParentFieldProps {
  /** Allowed parents (same type, not the ledger's own subtree). */
  ledgers: LedgerNode[];
  parent: LedgerNode | undefined;
  /** A new ledger's parent can be removed again; a stored one can only be changed (the engine never clears it). */
  clearable: boolean;
  disabled: boolean;
  onChange: (parentId: string | null) => void;
}

function ParentField({ ledgers, parent, clearable, disabled, onChange }: ParentFieldProps) {
  return (
    <div className="mb-ledger-form__parent">
      <LedgerPicker
        label="Parent account"
        ledgers={ledgers}
        value={parent?.id ?? null}
        onChange={onChange}
        placeholder="None (top level)"
        disabled={disabled}
        selectedLabel={parent ? `${parent.sortCode} ${parent.name}` : undefined}
      />
      {clearable && parent && !disabled ? (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          Clear parent
        </Button>
      ) : null}
    </div>
  );
}
