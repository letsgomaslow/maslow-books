import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { type PlainErrorContext, plainError } from "../format/plainError";
import { usePresence } from "./motion";

/** `--coach-dur-sheet`: a dismissed toast slides down over this before it is removed. */
const EXIT_MS = 320;

export type ToastTone = "info" | "success" | "error";

/** A button on the toast, e.g. "Create a rule for …"; choosing it closes the toast. */
export interface ToastAction {
  label: string;
  onClick: () => void;
  /** Undo of a save: the one action drawn in the Maslow teal (spec §8.14). */
  undo?: boolean;
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  /** How long it stays; null (errors) until dismissed. */
  durationMs: number | null;
  /** False once dismissed: it slides out, then `remove` drops it. */
  open: boolean;
}

interface ToastApi {
  /**
   * Shows a message in the polite live region. Errors stay until dismissed; a toast with an action for `durationMs`
   * (default 10 s), others 5 s; the time waits while the pointer is over it or focus is in it.
   */
  show: (message: string, opts?: { tone?: ToastTone; durationMs?: number; action?: ToastAction }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

/**
 * A failed write as an error toast in the owner's words (`plainError`, spec §5.8): "Could not {what}: {message}". The
 * fix, when there is one, is the toast's button; a link fix navigates.
 */
export function useFailureToast(): (what: string, error: unknown, ctx?: PlainErrorContext) => void {
  const { show } = useToast();
  const navigate = useNavigate();
  return useCallback(
    (what, error, ctx = {}) => {
      const { message, fix } = plainError(error, ctx);
      const action = fix
        ? { label: fix.label, onClick: "to" in fix ? () => void navigate(fix.to) : fix.onClick }
        : undefined;
      show(`Could not ${what}: ${message}`, { tone: "error", action });
    },
    [show, navigate],
  );
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * "Saved." with an Undo button, after a write the owner can take back (spec C3): the click runs `undo`, then says
 * "Undone." or why it couldn't. `undo` should not depend on the saving component still being on screen.
 */
export function useSavedUndoToast(): (undo: () => Promise<unknown>, message?: string) => void {
  const { show } = useToast();
  return useCallback(
    (undo, message = "Saved.") =>
      show(message, {
        tone: "success",
        action: {
          label: "Undo",
          undo: true,
          onClick: () =>
            void undo().then(
              () => show("Undone.", { tone: "success" }),
              (e: unknown) => show(`Could not undo: ${messageOf(e)}`, { tone: "error" }),
            ),
        },
      }),
    [show],
  );
}

const TONE_LABEL: Record<ToastTone, string> = { info: "Note", success: "Done", error: "Error" };

/**
 * Dismisses toast `id` after `ms`, waiting while the pointer is over it or focus is in it (the countdown starts again
 * once neither is). Listens on the element itself: pausing is not an interaction of its own.
 */
function useAutoDismiss(ms: number | null, id: number, dismiss: (id: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pause = () => setPaused(true);
    const resume = () => setPaused(false);
    const events: [string, () => void][] = [
      ["mouseenter", pause],
      ["mouseleave", resume],
      ["focusin", pause],
      ["focusout", resume],
    ];
    for (const [name, fn] of events) el.addEventListener(name, fn);
    return () => {
      for (const [name, fn] of events) el.removeEventListener(name, fn);
    };
  }, []);
  useEffect(() => {
    if (ms === null || paused) return;
    const timer = setTimeout(() => dismiss(id), ms);
    return () => clearTimeout(timer);
  }, [ms, paused, id, dismiss]);
  return ref;
}

interface ToastViewProps {
  t: ToastItem;
  dismiss: (id: number) => void;
  remove: (id: number) => void;
}

/** One toast: slides up on show and down on dismiss (spec §6 #5); a closing toast takes no clicks or keys. */
function ToastView({ t, dismiss, remove }: ToastViewProps) {
  const presence = usePresence(t.open, EXIT_MS);
  const ref = useAutoDismiss(t.open ? t.durationMs : null, t.id, dismiss);
  useEffect(() => {
    if (!presence.mounted) remove(t.id);
  }, [presence.mounted, remove, t.id]);
  if (!presence.mounted) return null;
  return (
    <div
      ref={ref}
      className={`mb-toast mb-toast--${t.tone}`}
      role={t.tone === "error" ? "alert" : "status"}
      data-state={presence.state}
      inert={!t.open}
    >
      <span className="mb-toast__label">{TONE_LABEL[t.tone]}</span>
      <span className="mb-toast__message">{t.message}</span>
      {t.action ? (
        <button
          type="button"
          className={t.action.undo ? "mb-toast__action mb-toast__action--undo" : "mb-toast__action"}
          onClick={() => {
            dismiss(t.id);
            t.action?.onClick();
          }}
        >
          {t.action.label}
        </button>
      ) : null}
      <button type="button" className="mb-toast__close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}

/**
 * Toasts for the shell. `resetKey` is the open business: changing it clears every toast, so one business's payees
 * and entries never show over another's (final review C I5).
 */
export function ToastProvider({ children, resetKey = null }: { children: ReactNode; resetKey?: string | null }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback(
    (id: number) => setItems((all) => all.map((t) => (t.id === id ? { ...t, open: false } : t))),
    [],
  );
  const remove = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const [shownFor, setShownFor] = useState(resetKey);
  if (shownFor !== resetKey) {
    setShownFor(resetKey);
    setItems([]);
  }
  const show = useCallback<ToastApi["show"]>((message, opts = {}) => {
    const id = nextId.current++;
    const tone = opts.tone ?? "info";
    const durationMs = tone === "error" ? null : (opts.durationMs ?? (opts.action ? 10_000 : 5000));
    // At most three shown: the oldest open ones give way; closing ones finish leaving on their own.
    setItems((all) => {
      const keep = new Set(all.filter((t) => t.open).slice(-2));
      return [
        ...all.filter((t) => !t.open || keep.has(t)),
        { id, message, tone, action: opts.action, durationMs, open: true },
      ];
    });
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <section className="mb-toasts" aria-label="Notifications" aria-live="polite">
        {items.map((t) => (
          <ToastView key={t.id} t={t} dismiss={dismiss} remove={remove} />
        ))}
      </section>
    </ToastContext.Provider>
  );
}
