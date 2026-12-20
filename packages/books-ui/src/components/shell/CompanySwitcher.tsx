import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useCompany } from "../../api/provider";
import type { Company } from "../../api/types";
import { formatDate } from "../../format/date";
import { Button } from "../Button";
import { CreateBusinessDialog } from "./CreateBusinessDialog";
import { useSwitchCompany } from "./companySwitch";
import { useDemoMode } from "./demoMode";
import { ResetDemoDialog, useDemoOpener } from "./OpenDemoAction";
import { useBooksStyle } from "./style";

/** How a business reads where it is named: the Mercury Books copy and demos say what they are (once, if the name already does). */
export function companyLabel(c: Company): string {
  if (c.kind === "mirror") return `${c.name} (Mercury Books copy, read-only)`;
  if (c.isDemo && !c.name.endsWith("(Demo)")) return `${c.name} (Demo)`;
  return c.name;
}

const byName = (a: Company, b: Company) => a.name.localeCompare(b.name);

/**
 * Real working businesses by name, then demos; in demo mode, demos only. The Mercury Books copy is never listed
 * (B4): it is picked only when nothing else exists, and then it shows as text, not as a choice.
 */
function listed(companies: Company[], demoMode: boolean): Company[] {
  if (demoMode) return companies.filter((c) => c.isDemo).sort(byName);
  const real = companies.filter((c) => !c.isDemo && c.kind !== "mirror").sort(byName);
  return [...real, ...companies.filter((c) => c.isDemo).sort(byName)];
}

/**
 * Header business switcher: a select when there is a choice (one business alone shows as text), the lock date as
 * context once there is one, and the "Businesses" menu (create a business; open, reset or exit the demo).
 * `compact` (a phone, spec §6.3): only the menu's button, showing the business's initial and naming it in full; the
 * menu then lists the businesses to switch to, with the lock date, above its actions.
 */
export function CompanySwitcher({ compact = false }: { compact?: boolean }) {
  const id = useId();
  const { company, companies } = useCompany();
  const demo = useDemoMode();
  const switchCompany = useSwitchCompany();
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState(false);
  const opener = useDemoOpener();
  const classic = useBooksStyle() === "classic";
  if (!company) return null;
  const options = listed(companies, demo.on);
  const menu = {
    onCreate: () => setCreating(true),
    onOpenDemo: () => void opener.run(),
    onResetDemo: () => setResetting(true),
  };
  const switcher = compact ? { company, options, onSwitch: switchCompany } : undefined;
  return (
    <div className="mb-company">
      {compact ? null : options.length > 1 ? (
        <>
          <label htmlFor={id} className="mb-sr-only">
            Business
          </label>
          <select id={id} className="mb-select" value={company.id} onChange={(e) => switchCompany(e.target.value)}>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {companyLabel(c)}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="mb-company__name">{company.name}</span>
      )}
      {compact ? null : <CloseNote closeDate={company.closeDate} classic={classic} />}
      <BusinessesMenu {...menu} switcher={switcher} />
      {opener.pending ? (
        <span className="mb-company__meta" role="status">
          Opening the demo business…
        </span>
      ) : null}
      {opener.error ? (
        <span
          className="mb-field__problem"
          role="alert"
        >{`Could not open the demo business: ${opener.error.message}`}</span>
      ) : null}
      {creating ? <CreateBusinessDialog onClose={() => setCreating(false)} /> : null}
      {resetting ? <ResetDemoDialog onClose={() => setResetting(false)} /> : null}
    </div>
  );
}

interface MenuAction {
  label: string;
  run: () => void;
}

const lockedText = (closeDate: string): string => `Locked through ${formatDate(closeDate, "long")}`;

/**
 * The note beside the business. Coach: the lock date, once there is one. Classic: the 2026-11-27 original's
 * accounting words, always shown (F3); the plain-words guard checks Coach only (R7).
 */
function CloseNote({ closeDate, classic }: { closeDate: string | null; classic: boolean }) {
  if (classic) {
    const text = closeDate ? `Closed through ${formatDate(closeDate, "long")}` : "No closed periods";
    return <span className="mb-company__meta">{text}</span>;
  }
  return closeDate ? <span className="mb-company__meta">{lockedText(closeDate)}</span> : null;
}

/** The compact switcher's part of the menu: the open business, and the ones it can switch to. */
interface MenuSwitcher {
  company: Company;
  options: Company[];
  onSwitch: (id: string) => void;
}

interface MenuProps {
  onCreate: () => void;
  /** Opens the Demo business, building it the first time. */
  onOpenDemo: () => void;
  onResetDemo: () => void;
  /** Compact form: the button shows the business's initial and names it; the menu lists the businesses first. */
  switcher?: MenuSwitcher;
}

/** The menu's items: plain actions, and (compact) the businesses as radio items. */
const ITEMS = "[role=menuitem], [role=menuitemradio]";

/** The businesses as radio items (the open one checked, with its lock date), then a line under them. */
function BusinessItems({ switcher, onPick }: { switcher: MenuSwitcher; onPick: (id: string) => void }) {
  const { company, options } = switcher;
  const choices = options.some((c) => c.id === company.id) ? options : [company, ...options];
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a menu's items are grouped by role=group (a fieldset is a form's group) */}
      <div role="group" aria-label="Business">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            role="menuitemradio"
            aria-checked={c.id === company.id}
            className="mb-menu__item"
            onClick={() => onPick(c.id)}
          >
            {companyLabel(c)}
            {c.id === company.id && c.closeDate ? (
              <span className="mb-menu__meta">{lockedText(c.closeDate)}</span>
            ) : null}
          </button>
        ))}
      </div>
      <hr className="mb-menu__separator" />
    </>
  );
}

function useMenuActions({ onCreate, onOpenDemo, onResetDemo }: MenuProps): MenuAction[] {
  const demo = useDemoMode();
  if (demo.on) {
    return [
      { label: "Exit demo mode", run: demo.exit },
      { label: "Reset demo…", run: onResetDemo },
    ];
  }
  return [
    { label: "Create a business…", run: onCreate },
    { label: "Open the demo business", run: onOpenDemo },
  ];
}

/** The first letter of a business's name, for the compact switcher's face. */
const initial = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? "?";

/** A menu button: arrow keys move between items, Esc or Tab closes it, and focus returns to the button. */
function BusinessesMenu(props: MenuProps) {
  const { switcher } = props;
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const actions = useMenuActions(props);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [open]);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  };
  return (
    <div className="mb-menu">
      <Button
        ref={button}
        size="sm"
        className={switcher ? "mb-company__compact" : undefined}
        aria-label={switcher ? `Businesses, ${companyLabel(switcher.company)}` : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        {switcher ? <span aria-hidden="true">{initial(switcher.company.name)}</span> : "Businesses"}
      </Button>
      {open ? (
        <>
          <div className="mb-menu__scrim" aria-hidden="true" onClick={() => close(false)} />
          <div
            id={menuId}
            ref={menu}
            role="menu"
            aria-label="Businesses"
            className="mb-menu__list"
            onKeyDown={onKeyDown}
          >
            {switcher ? (
              <BusinessItems
                switcher={switcher}
                onPick={(id) => {
                  close(true);
                  if (id !== switcher.company.id) switcher.onSwitch(id);
                }}
              />
            ) : null}
            {actions.map((a) => (
              <button
                key={a.label}
                type="button"
                role="menuitem"
                className="mb-menu__item"
                onClick={() => {
                  // Focus goes back to the button first, so a dialog the action opens returns focus there.
                  close(true);
                  a.run();
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
