import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useCompany } from "../../api/provider";
import type { Company } from "../../api/types";
import { formatDate } from "../../format/date";
import { Button } from "../Button";
import { CreateBusinessDialog } from "./CreateBusinessDialog";
import { useSwitchCompany } from "./companySwitch";
import { useDemoMode } from "./demoMode";
import { ResetDemoDialog, useDemoOpener } from "./OpenDemoAction";

/** How a business reads in the switcher: the mirror and demos say what they are (once, if the name already does). */
export function companyLabel(c: Company): string {
  if (c.kind === "mirror") return `${c.name} (Mercury mirror, read-only)`;
  if (c.isDemo && !c.name.endsWith("(Demo)")) return `${c.name} (Demo)`;
  return c.name;
}

const byName = (a: Company, b: Company) => a.name.localeCompare(b.name);

/**
 * Real working businesses by name, then demos; in demo mode, demos only. The Mercury mirror is listed only while it
 * is the current company, so a select never shows a value it lacks.
 */
function listed(companies: Company[], demoMode: boolean, currentId: string): Company[] {
  if (demoMode) return companies.filter((c) => c.isDemo).sort(byName);
  const real = companies.filter((c) => !c.isDemo && (c.kind !== "mirror" || c.id === currentId)).sort(byName);
  return [...real, ...companies.filter((c) => c.isDemo).sort(byName)];
}

/**
 * Header business switcher: a select when there is a choice (one business alone shows as text), the close date as
 * context, and the "Businesses" menu (create a business; open, reset or exit the demo).
 */
export function CompanySwitcher() {
  const id = useId();
  const { company, companies } = useCompany();
  const demo = useDemoMode();
  const switchCompany = useSwitchCompany();
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState(false);
  const opener = useDemoOpener();
  if (!company) return null;
  const options = listed(companies, demo.on, company.id);
  const menu = {
    onCreate: () => setCreating(true),
    onOpenDemo: () => void opener.run(),
    onResetDemo: () => setResetting(true),
  };
  return (
    <div className="mb-company">
      {options.length > 1 ? (
        <>
          <label htmlFor={id} className="mb-sr-only">
            Company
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
      <span className="mb-company__meta">
        {company.closeDate ? `Closed through ${formatDate(company.closeDate, "long")}` : "No closed periods"}
      </span>
      <BusinessesMenu {...menu} />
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

interface MenuProps {
  onCreate: () => void;
  /** Opens the Demo business, building it the first time. */
  onOpenDemo: () => void;
  onResetDemo: () => void;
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

/** A menu button: arrow keys move between items, Esc or Tab closes it, and focus returns to the button. */
function BusinessesMenu(props: MenuProps) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const actions = useMenuActions(props);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [open]);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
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
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        Businesses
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
