import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";

export type ToastTone = "info" | "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastApi {
  /** Shows a message in the polite live region; errors stay until dismissed, others for `durationMs`. */
  show: (message: string, opts?: { tone?: ToastTone; durationMs?: number }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

const TONE_LABEL: Record<ToastTone, string> = { info: "Note", success: "Done", error: "Error" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback<ToastApi["show"]>(
    (message, opts = {}) => {
      const id = nextId.current++;
      const tone = opts.tone ?? "info";
      setItems((all) => [...all.slice(-2), { id, message, tone }]);
      if (tone !== "error") setTimeout(() => dismiss(id), opts.durationMs ?? 5000);
    },
    [dismiss],
  );
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <section className="mb-toasts" aria-label="Notifications" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`mb-toast mb-toast--${t.tone}`} role={t.tone === "error" ? "alert" : "status"}>
            <span className="mb-toast__label">{TONE_LABEL[t.tone]}</span>
            <span className="mb-toast__message">{t.message}</span>
            <button type="button" className="mb-toast__close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              ×
            </button>
          </div>
        ))}
      </section>
    </ToastContext.Provider>
  );
}
