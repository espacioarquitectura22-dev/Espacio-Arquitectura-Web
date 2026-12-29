import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
let nextToastId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = nextToastId++;
    setItems((prev) => [...prev.slice(-3), { id, kind, message }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none no-print"
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto flex items-start gap-2.5 border px-3.5 py-3 text-xs shadow-sm transition-all bg-white dark:bg-[#1C1C1C] text-[#1A1A1A] dark:text-[#F2F2F2] ${
              item.kind === 'success'
                ? 'border-[#4E7A66]'
                : item.kind === 'error'
                  ? 'border-[#A8544E]'
                  : 'border-[#1A1A1A] dark:border-[#9A9A9A]'
            }`}
          >
            {item.kind === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-[#4E7A66] shrink-0 mt-0.5" />
            )}
            {item.kind === 'error' && (
              <AlertTriangle className="w-4 h-4 text-[#A8544E] shrink-0 mt-0.5" />
            )}
            {item.kind === 'info' && (
              <Info className="w-4 h-4 text-[#666666] dark:text-[#A3A3A3] shrink-0 mt-0.5" />
            )}
            <p className="flex-1 leading-relaxed">{item.message}</p>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="text-[#8A8A8A] hover:text-[#1A1A1A] dark:hover:text-[#F2F2F2] cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast debe usarse dentro de ToastProvider');
  return ctx;
}
