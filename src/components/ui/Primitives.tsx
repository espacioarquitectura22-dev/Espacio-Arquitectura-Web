import { useEffect, type ReactNode } from 'react';
import { X, RefreshCw, ChevronRight } from 'lucide-react';

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-2xl',
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-white dark:bg-[#1C1C1C] border border-[#DCDCDC] dark:border-[#2E2E2E] shadow-xl`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#EAEAEA] dark:border-[#2A2A2A]">
          <div>
            <h2 className="font-display text-xl font-medium tracking-tight text-[#1A1A1A] dark:text-[#F2F2F2] leading-tight">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-[#666666] dark:text-[#A3A3A3] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#666666] hover:text-[#1A1A1A] dark:text-[#A3A3A3] dark:hover:text-[#F2F2F2] cursor-pointer"
            aria-label="Cerrar ventana"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[#EAEAEA] dark:border-[#2A2A2A] flex items-center justify-end gap-2.5 bg-[#F7F7F7] dark:bg-[#181818]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ModuleHeader({
  title,
  description,
  actions,
  lastLoadedAt,
  onRefresh,
  refreshing,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  lastLoadedAt?: number | null;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#DCDCDC] dark:border-[#2E2E2E]">
      <div className="min-w-0">
        <h1 className="font-display text-3xl sm:text-[32px] font-medium text-[#1A1A1A] dark:text-[#F2F2F2] leading-tight tracking-[-0.02em] text-balance">
          {title}
        </h1>
        <p className="text-xs sm:text-[13px] text-[#666666] dark:text-[#A3A3A3] mt-1 max-w-2xl">
          {description}
        </p>
        {lastLoadedAt ? (
          <p className="text-[11px] font-mono text-[#7A7A7A] dark:text-[#8A8A8A] mt-1.5">
            Caché local · Actualizado {new Date(lastLoadedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="ea-btn-secondary"
            title="Refrescar desde Firestore"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        )}
        {actions}
      </div>
    </div>
  );
}

export function StatusText({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'sage' | 'terracotta' | 'slate';
}) {
  const colorMap: Record<typeof tone, string> = {
    neutral: 'text-[#666666] dark:text-[#C8C8C8]',
    sage: 'text-[#3F6B57] dark:text-[#83B09A]',
    terracotta: 'text-[#8F3F3A] dark:text-[#DA8C86]',
    slate: 'text-[#4A5E72] dark:text-[#9AB0C8]',
  };
  return (
    <span className={`text-[11px] font-semibold tracking-wide whitespace-nowrap ${colorMap[tone]}`}>
      {label}
    </span>
  );
}

export function statusToneFor(raw?: string): 'neutral' | 'sage' | 'terracotta' | 'slate' {
  const s = (raw || '').toUpperCase();
  if (
    ['COMPLETADA', 'APROBADA', 'VERIFICADA', 'LIQUIDADO', 'PAGADA', 'VIGENTE', 'DISPONIBLE', 'FACTURADA', 'AUTORIZADA', 'ACTIVO', 'EN_EJECUCION'].some((k) =>
      s.includes(k),
    )
  ) {
    return 'sage';
  }
  if (
    ['CANCELADA', 'RECHAZADA', 'VENCIDO', 'URGENTE', 'BAJA', 'ALTA', 'FALTA', 'SIN REGISTRAR'].some((k) =>
      s.includes(k),
    )
  ) {
    return 'terracotta';
  }
  if (
    ['PENDIENTE', 'PARCIAL', 'EN_PROCESO', 'TRÁMITE', 'TRAMITE', 'MANTENIMIENTO', 'POR AUTORIZAR', 'RETARDO', 'ASIGNADA', 'PLANEACION'].some((k) =>
      s.includes(k),
    )
  ) {
    return 'slate';
  }
  return 'neutral';
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="ea-card p-10 text-center">
      <h3 className="font-display text-xl font-medium text-[#1A1A1A] dark:text-[#F2F2F2]">
        {title}
      </h3>
      <p className="text-xs text-[#666666] dark:text-[#A3A3A3] max-w-md mx-auto mt-1.5 leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingRows({ cols = 6, rows = 5 }: { cols?: number; rows?: number }) {
  return (
    <div className="ea-card overflow-hidden">
      <div className="divide-y divide-[#EAEAEA] dark:divide-[#262626]">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="flex items-center gap-4 px-4 py-3.5 animate-pulse">
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div
                key={cIdx}
                className="h-3 bg-[#EAEAEA] dark:bg-[#2A2A2A] flex-1"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="border border-[#A8544E]/50 bg-[#A8544E]/8 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <p className="text-xs text-[#8F3F3A] dark:text-[#DA8C86] leading-relaxed">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="ea-btn-secondary shrink-0">
          Reintentar
        </button>
      )}
    </div>
  );
}

export function LoadMoreBar({
  count,
  hasMore,
  loading,
  onLoadMore,
}: {
  count: number;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
}) {
  return (
    <div className="flex items-center justify-between pt-3 text-xs text-[#666666] dark:text-[#A3A3A3]">
      <span className="font-mono tabular-nums">{count} registros cargados</span>
      {hasMore ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loading}
          className="ea-btn-secondary"
        >
          <span>{loading ? 'Cargando…' : 'Cargar más'}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      ) : (
        <span className="text-[11px]">Fin de los resultados actuales</span>
      )}
    </div>
  );
}

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-[#DCDCDC] dark:border-[#2E2E2E]">
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`px-3.5 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border-b-2 transition-colors ${
              active
                ? 'border-[#1A1A1A] dark:border-[#F2F2F2] text-[#1A1A1A] dark:text-[#F2F2F2]'
                : 'border-transparent text-[#666666] dark:text-[#A3A3A3] hover:text-[#1A1A1A] dark:hover:text-[#F2F2F2]'
            }`}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className="ml-1.5 font-mono text-[11px] opacity-70">({tab.count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
