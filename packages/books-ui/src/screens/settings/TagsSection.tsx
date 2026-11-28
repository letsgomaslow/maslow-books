import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import {
  useCreateTag,
  useCreateTagGroup,
  useDeleteTag,
  useDeleteTagGroup,
  useRenameTagGroup,
  useTags,
  useUpdateTag,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { TagGroup, TagItem, UngroupedTagGroupId } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { useToast } from "../../components/Toast";
import { Section } from "./Section";

/** The list's bucket of tags without a group: not a group (no rename or delete), and `groupId: null` in writes. */
const UNGROUPED: UngroupedTagGroupId = "ungrouped";

const INTRO =
  "Tags label transactions, for example by project or client. Clear Enabled to stop offering a tag. " +
  "A tag can be deleted only while nothing uses it.";

/**
 * Settings → Tags: each group with its tags, "Add group" and "Add tag", rename in place, Enabled, and Delete for a tag
 * nothing uses (or a group with no tags). The mirror lists them only.
 */
export function TagsSection() {
  const { readOnly } = useCompany();
  const tags = useTags();
  const groups = tags.data?.groups ?? [];
  const load = loadState(tags);
  let body: ReactNode;
  if (load.kind === "failed") body = <ErrorAlert message={`Could not load tags: ${load.error.message}`} />;
  else if (load.kind === "loading") body = <p className="mb-report__loading">Loading tags…</p>;
  else if (groups.length === 0) {
    body = <p className="mb-muted">{readOnly ? "No tags." : "No tags yet. Add a group, then add tags to it."}</p>;
  } else body = groups.map((g) => <TagGroupBlock key={g.id} group={g} readOnly={readOnly} />);
  return (
    <Section title="Tags" id="tags">
      <p className="mb-settings__text">{readOnly ? "This copy of your Mercury Books is read-only." : INTRO}</p>
      {body}
      {readOnly || load.kind !== "ready" ? null : <AddForms groups={groups} />}
    </Section>
  );
}

function TagGroupBlock({ group, readOnly }: { group: TagGroup; readOnly: boolean }) {
  const isGroup = group.id !== UNGROUPED && !readOnly;
  const rename = useRenameTagGroup();
  const remove = useDeleteTagGroup();
  const toast = useToast();
  const onDelete = () =>
    remove.mutate(
      { groupId: group.id },
      { onError: (e) => toast.show(`Could not delete the group: ${e.message}`, { tone: "error" }) },
    );
  return (
    <div className="mb-settings__tag-group">
      <div className="mb-settings__tag-head">
        <Renamable
          name={group.name}
          editable={isGroup}
          heading
          onRename={(name) => rename.mutateAsync({ groupId: group.id, name })}
        />
        {isGroup && group.tags.length === 0 ? (
          <Button size="sm" variant="ghost" aria-label={`Delete group ${group.name}`} onClick={onDelete}>
            Delete group
          </Button>
        ) : null}
      </div>
      {group.tags.length === 0 ? (
        <p className="mb-muted">No tags in this group.</p>
      ) : (
        <ul className="mb-settings__tags">
          {group.tags.map((t) => (
            <TagRow key={t.id} tag={t} readOnly={readOnly} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One tag: its name (rename in place), Enabled, whether it's used, and Delete while nothing uses it. */
function TagRow({ tag, readOnly }: { tag: TagItem; readOnly: boolean }) {
  const update = useUpdateTag();
  const remove = useDeleteTag();
  const toast = useToast();
  const fail = (what: string) => (e: Error) => toast.show(`Could not ${what}: ${e.message}`, { tone: "error" });
  return (
    <li className="mb-settings__tag">
      <Renamable
        name={tag.name}
        editable={!readOnly}
        onRename={(name) => update.mutateAsync({ tagId: tag.id, patch: { name } })}
      />
      {readOnly ? null : (
        <label className="mb-settings__check">
          <input
            type="checkbox"
            aria-label={`Enabled: ${tag.name}`}
            checked={tag.enabled}
            disabled={update.isPending}
            onChange={(e) =>
              update.mutate(
                { tagId: tag.id, patch: { enabled: e.target.checked } },
                { onError: fail("change the tag") },
              )
            }
          />
          Enabled
        </label>
      )}
      {tag.enabled ? null : <span className="mb-muted">Disabled</span>}
      <span className="mb-muted">{tag.usageCount > 0 ? "In use" : "Not used"}</span>
      {readOnly || tag.usageCount > 0 ? null : (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Delete ${tag.name}`}
          onClick={() => remove.mutate({ tagId: tag.id }, { onError: fail("delete the tag") })}
        >
          Delete
        </Button>
      )}
    </li>
  );
}

interface RenamableProps {
  name: string;
  editable: boolean;
  /** A group's name: shown as its heading. */
  heading?: boolean;
  onRename: (name: string) => Promise<unknown>;
}

/** A name with "Rename": the name becomes a field (Enter saves, Esc cancels and returns to Rename). */
function Renamable({ name, editable, heading, onRename }: RenamableProps) {
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const stop = () => {
    setEditing(false);
    // After the field unmounts, the Rename button is back.
    requestAnimationFrame(() => trigger.current?.focus());
  };
  if (editing) {
    return (
      <NameForm
        label={`New name for ${name}`}
        initial={name}
        submitLabel="Save"
        onSave={(next) => onRename(next).then(stop)}
        onCancel={stop}
      />
    );
  }
  return (
    <span className="mb-settings__tag-name">
      {heading ? <h3 className="mb-section-title">{name}</h3> : <span>{name}</span>}
      {editable ? (
        <Button ref={trigger} size="sm" variant="ghost" aria-label={`Rename ${name}`} onClick={() => setEditing(true)}>
          Rename
        </Button>
      ) : null}
    </span>
  );
}

interface NameFormProps {
  label: string;
  initial?: string;
  submitLabel: string;
  /** Saves; a refusal keeps the form open with the server's words. */
  onSave: (name: string) => Promise<unknown>;
  onCancel: () => void;
  children?: ReactNode;
}

/** A name field with Save and Cancel; Esc cancels. */
function NameForm({ label, initial = "", submitLabel, onSave, onCancel, children }: NameFormProps) {
  const id = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    await onSave(name).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    setSaving(false);
  };
  return (
    <form
      className="mb-settings__tag-form"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <label htmlFor={id} className="mb-sr-only">
        {label}
      </label>
      {/* biome-ignore lint/a11y/noAutofocus: the field replaces the button just pressed */}
      <input id={id} className="mb-input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      {children}
      <Button type="submit" size="sm" variant="primary" disabled={saving}>
        {submitLabel}
      </Button>
      <Button size="sm" onClick={onCancel}>
        Cancel
      </Button>
      <ErrorAlert message={error} />
    </form>
  );
}

/** "Add group" and "Add tag" (to a group, or to none: `groupId: null`, never "ungrouped"). */
function AddForms({ groups }: { groups: TagGroup[] }) {
  const [open, setOpen] = useState<"group" | "tag" | null>(null);
  const createGroup = useCreateTagGroup();
  const createTag = useCreateTag();
  const realGroups = groups.filter((g) => g.id !== UNGROUPED);
  const [groupId, setGroupId] = useState("");
  const groupSelectId = useId();
  const buttons = useRef<HTMLDivElement>(null);
  const close = () => {
    const was = open;
    setOpen(null);
    // Back to the button that opened the form, once it is rendered again.
    requestAnimationFrame(() => buttons.current?.querySelector<HTMLElement>(`[data-add="${was}"]`)?.focus());
  };
  if (open === "group") {
    const save = (name: string) => createGroup.mutateAsync({ name }).then(close);
    return <NameForm label="Group name" submitLabel="Save group" onSave={save} onCancel={close} />;
  }
  if (open === "tag") {
    const save = (name: string) => createTag.mutateAsync({ name, groupId: groupId || null }).then(close);
    return (
      <NameForm label="Tag name" submitLabel="Save tag" onSave={save} onCancel={close}>
        <label htmlFor={groupSelectId} className="mb-sr-only">
          Group
        </label>
        <select id={groupSelectId} className="mb-select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">No group</option>
          {realGroups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </NameForm>
    );
  }
  return (
    <div ref={buttons} className="mb-settings__actions">
      <Button data-add="group" onClick={() => setOpen("group")}>
        Add group
      </Button>
      <Button data-add="tag" onClick={() => setOpen("tag")}>
        Add tag
      </Button>
    </div>
  );
}
