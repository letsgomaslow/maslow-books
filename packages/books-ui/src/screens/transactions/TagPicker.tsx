import { useId, useState } from "react";
import { useSetEntryTags, useTags } from "../../api/hooks";
import type { TagGroup, TransactionRow } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { Icon } from "../../components/icons";
import { type Loadable, LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { useToast } from "../../components/Toast";

type Tag = { id: string; name: string };

/** How many tag names a grid cell shows before "+n". */
const CELL_TAGS = 2;

/** The Tags cell: the first names, then "+n"; every name in the title. Empty (nothing at all) for a row without tags. */
export function TagsCell({ tags }: { tags: Tag[] }) {
  if (tags.length === 0) return null;
  const names = tags.map((t) => t.name);
  const more = names.length - CELL_TAGS;
  return (
    <span className="mb-tx-tags" title={names.join(", ")}>
      <span className="mb-tx-tags__names">{names.slice(0, CELL_TAGS).join(", ")}</span>
      {more > 0 ? <span className="mb-tx-tags__more">{` +${more}`}</span> : null}
    </span>
  );
}

/** The groups' tags that `keep` allows, by group, dropping groups left empty. */
export function tagOptions(groups: TagGroup[], keep: (tag: TagGroup["tags"][number]) => boolean): TagGroup[] {
  return groups.map((g) => ({ ...g, tags: g.tags.filter(keep) })).filter((g) => g.tags.length > 0);
}

interface TagSelectProps {
  label: string;
  groups: TagGroup[];
  value: string;
  onChange: (tagId: string) => void;
  disabled?: boolean;
}

/** A native select of tags, one optgroup per tag group (keyboard and screen readers as any select). */
function TagSelect({ label, groups, value, onChange, disabled }: TagSelectProps) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {label}
      </label>
      <select
        id={id}
        className="mb-select"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose a tag</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.name}>
            {g.tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

interface TagPickerProps {
  entryId: string;
  /** The entry's tags (its category lines'). */
  tags: Tag[];
  /** The mirror: the tags are listed, nothing changes them. */
  readOnly: boolean;
  /** A closed-period entry: tags still change (they are labels); its category doesn't. */
  locked: boolean;
}

interface TagChipsProps {
  tags: Tag[];
  /** Omitted: the tags are only listed (the mirror). */
  onRemove?: (tagId: string) => void;
  disabled: boolean;
}

function TagChips({ tags, onRemove, disabled }: TagChipsProps) {
  if (tags.length === 0) return <p className="mb-muted">No tags</p>;
  return (
    <ul className="mb-entry-tags__list">
      {tags.map((t) => (
        <li key={t.id} className="mb-entry-tags__tag">
          <span>{t.name}</span>
          {onRemove ? (
            <button
              type="button"
              className="mb-icon-button"
              aria-label={`Remove tag ${t.name}`}
              disabled={disabled}
              onClick={() => onRemove(t.id)}
            >
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** "Add tag": choose a tag, then Add (choosing alone, or arrowing through the list, writes nothing). */
function AddTag(props: { groups: TagGroup[]; disabled: boolean; onAdd: (tagId: string) => void }) {
  const [tagId, setTagId] = useState("");
  // A tag just added leaves the list: forget it.
  const chosen = props.groups.some((g) => g.tags.some((t) => t.id === tagId)) ? tagId : "";
  return (
    <div className="mb-entry-tags__add">
      <TagSelect label="Add tag" groups={props.groups} value={chosen} onChange={setTagId} />
      <Button size="sm" disabled={!chosen || props.disabled} onClick={() => props.onAdd(chosen)}>
        Add
      </Button>
    </div>
  );
}

/**
 * A failed tags load, said with Try again: without it, every control built from the tag list would silently vanish
 * and read as "no tags here".
 */
export function TagsLoadFailure({ tags }: { tags: Loadable }) {
  return <LoadFailureAlert what="Could not load tags" failure={useLoadFailure([tags])} />;
}

/** The entry panel's tags: each with Remove, and "Add tag" offering the enabled tags the entry lacks. */
export function TagPicker({ entryId, tags, readOnly, locked }: TagPickerProps) {
  const setTags = useSetEntryTags();
  const tagList = useTags();
  const groups = tagList.data?.groups ?? [];
  const toast = useToast();
  const has = new Set(tags.map((t) => t.id));
  const addable = tagOptions(groups, (t) => t.enabled && !has.has(t.id));
  const change = (patch: { add?: string[]; remove?: string[] }) =>
    setTags.mutate(
      { entryIds: [entryId], ...patch },
      { onError: (e) => toast.show(`Could not change tags: ${e.message}`, { tone: "error" }) },
    );
  return (
    <fieldset className="mb-entry-tags">
      <legend className="mb-section-title">Tags</legend>
      {locked && !readOnly ? <p className="mb-muted">Closed period: only tags can change</p> : null}
      {readOnly ? null : <TagsLoadFailure tags={tagList} />}
      <TagChips
        tags={tags}
        onRemove={readOnly ? undefined : (id) => change({ remove: [id] })}
        disabled={setTags.isPending}
      />
      {readOnly || addable.length === 0 ? null : (
        <AddTag groups={addable} disabled={setTags.isPending} onAdd={(id) => change({ add: [id] })} />
      )}
    </fieldset>
  );
}

/** `Trip added to 2 transactions`, with how many already had it (or didn't have it) when some were left as they were. */
function bulkResult(mode: "add" | "remove", tag: string, updated: number, entries: number): string {
  const noun = (n: number) => `${n} ${n === 1 ? "transaction" : "transactions"}`;
  const done = mode === "add" ? `${tag} added to ${noun(updated)}` : `${tag} removed from ${noun(updated)}`;
  const same = entries - updated;
  if (same === 0) return done;
  return `${done}; ${same} ${mode === "add" ? "already had it" : "didn't have it"}`;
}

interface BulkTagDialogProps {
  mode: "add" | "remove";
  rows: TransactionRow[];
  onClose: () => void;
  /** The tags were changed: the screen clears the selection. */
  onDone: () => void;
}

/**
 * "Add tag" / "Remove tag" for the selected rows, closed-period ones included (tags are labels). Add offers the
 * enabled tags; Remove offers the tags the selected rows carry (a disabled one too).
 */
export function BulkTagDialog({ mode, rows, onClose, onDone }: BulkTagDialogProps) {
  const groups = useTags().data?.groups ?? [];
  const setTags = useSetEntryTags();
  const toast = useToast();
  const [tagId, setTagId] = useState("");
  const onRows = new Set(rows.flatMap((r) => r.tags.map((t) => t.id)));
  const options = tagOptions(groups, (t) => (mode === "add" ? t.enabled : onRows.has(t.id)));
  const entryIds = [...new Set(rows.map((r) => r.entryId))];
  const title = mode === "add" ? "Add tag" : "Remove tag";
  const apply = () => {
    const name = options.flatMap((g) => g.tags).find((t) => t.id === tagId)?.name ?? "Tag";
    const input = mode === "add" ? { entryIds, add: [tagId] } : { entryIds, remove: [tagId] };
    setTags.mutate(input, {
      onSuccess: ({ updated }) => {
        toast.show(bulkResult(mode, name, updated, entryIds.length), { tone: "success" });
        onDone();
        onClose();
      },
    });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={title}
      description={`For ${rows.length} selected ${rows.length === 1 ? "transaction" : "transactions"}.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!tagId || setTags.isPending} onClick={apply}>
            {title}
          </Button>
        </>
      }
    >
      <TagSelect label="Tag" groups={options} value={tagId} onChange={setTagId} />
      <ErrorAlert message={setTags.error?.message} />
    </Dialog>
  );
}
