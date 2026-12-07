"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { X, CheckCircle2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Modal (native <dialog>: focus trap, Esc to close) ──
export function Modal({ open, onClose, title, description, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "lg" | "xl" }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const widths = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" };
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn("m-auto w-[calc(100%-2rem)] rounded-2xl border border-line bg-white p-0 shadow-2xl", widths[size])}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-ink">{title}</h2>
              {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
            </div>
            <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-6 py-5">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line bg-slate-50/60 px-6 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

// ── Toasts ──
type Toast = { id: number; kind: "success" | "error"; message: string };
const ToastCtx = createContext<(kind: Toast["kind"], message: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(380px,calc(100%-2rem))] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cn("pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white px-4 py-3 text-sm shadow-lg", t.kind === "success" ? "border-emerald-200" : "border-rose-200")}>
            {t.kind === "success" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" />}
            <span className="text-slate-700">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ── Confirm dialog ──
export function ConfirmButton({ children, title, message, confirmLabel = "Confirm", onConfirm, className, danger = true }: { children: ReactNode; title: string; message: string; confirmLabel?: string; onConfirm: () => Promise<void> | void; className?: string; danger?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {children}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        size="sm"
        footer={
          <>
            <button className="h-9 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-slate-50" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              disabled={busy}
              className={cn("h-9 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50", danger ? "bg-rose-600 hover:bg-rose-700" : "bg-brand-600 hover:bg-brand-700")}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Working…" : confirmLabel}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">{message}</p>
      </Modal>
    </>
  );
}

// ── Searchable multi-select (checkbox list with filter) ──
export function MultiSelect({ name, options, defaultValue = [], placeholder = "Search…" }: { name: string; options: { value: string; label: string; hint?: string }[]; defaultValue?: string[]; placeholder?: string }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>(defaultValue);
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="rounded-lg border border-line bg-white shadow-sm">
      {/* Submitted values live in hidden inputs so filtering never drops a selection. */}
      <input type="hidden" data-multi-name={name} />
      {sel.map((v) => <input key={v} type="hidden" name={name} value={v} />)}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="w-full border-b border-line px-3 py-2 text-sm focus:outline-none" />
      <div className="max-h-48 overflow-y-auto p-1 scrollbar-thin">
        {shown.length === 0 && <p className="px-2 py-3 text-center text-xs text-muted">No matches</p>}
        {shown.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
            <input
              type="checkbox"
              value={o.value}
              checked={sel.includes(o.value)}
              onChange={(e) => setSel((s) => (e.target.checked ? [...s, o.value] : s.filter((x) => x !== o.value)))}
              className="size-4 rounded border-slate-300 accent-brand-600"
            />
            <span className="flex-1 truncate">{o.label}</span>
            {o.hint && <span className="text-xs text-muted">{o.hint}</span>}
          </label>
        ))}
      </div>
      <div className="border-t border-line px-3 py-1.5 text-[11px] text-muted">{sel.length} selected</div>
    </div>
  );
}
