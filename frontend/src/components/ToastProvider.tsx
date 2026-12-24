import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  time: string;
  onUndo?: () => void;
}

interface ToastContextValue {
  push: (title: string, opts?: { kind?: ToastKind; detail?: string; onUndo?: () => void }) => void;
}

const ToastContext = createContext<ToastContextValue>({ push: () => undefined });

let nextToastId = 1;

export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (title: string, opts?: { kind?: ToastKind; detail?: string; onUndo?: () => void }) => {
      const id = nextToastId++;
      const now = new Date();
      const time = now.toTimeString().slice(0, 8);
      const item: ToastItem = {
        id,
        kind: opts?.kind || 'info',
        title,
        detail: opts?.detail,
        time,
        onUndo: opts?.onUndo,
      };
      setItems((prev) => [item, ...prev].slice(0, 4));
      window.setTimeout(() => dismiss(id), opts?.onUndo ? 6000 : 3800);
    },
    [dismiss]
  );

  const iconFor = (k: ToastKind) => {
    if (k === 'success') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />;
    if (k === 'error') return <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />;
    if (k === 'warning') return <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />;
    return <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />;
  };

  const borderFor = (k: ToastKind) => {
    if (k === 'success') return 'border-emerald-500/40';
    if (k === 'error') return 'border-rose-500/45';
    if (k === 'warning') return 'border-amber-500/45';
    return 'border-slate-600/50';
  };

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none"
        aria-live="polite"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl bg-[#0c1424]/95 border ${borderFor(t.kind)} shadow-2xl px-3.5 py-2.5 flex items-start gap-2.5`}
          >
            {iconFor(t.kind)}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-white truncate">{t.title}</span>
                <span className="mono-num text-[9.5px] text-slate-500 shrink-0">{t.time}</span>
              </div>
              {t.detail && <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{t.detail}</div>}
              {t.onUndo && (
                <button
                  type="button"
                  onClick={() => {
                    t.onUndo?.();
                    dismiss(t.id);
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-400 hover:text-amber-300"
                >
                  <RotateCcw className="w-3 h-3" /> Undo
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="text-slate-500 hover:text-white shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
