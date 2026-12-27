import { AlertCircle, AlertTriangle, CheckCircle2, HelpCircle, XCircle } from 'lucide-react';
import type { StockHealthStatus } from '../lib/calculations.ts';
import { formatPercentBR } from '../lib/format.ts';

export function getStockStatusMeta(status: StockHealthStatus) {
  switch (status) {
    case 'ok':
      return {
        label: 'Suficiente',
        barColor: 'bg-emerald-500',
        textColor: 'text-emerald-700 dark:text-emerald-400',
        bgSoft: 'bg-emerald-50 dark:bg-emerald-950/40',
        Icon: CheckCircle2,
      };
    case 'low':
      return {
        label: 'Baixo',
        barColor: 'bg-amber-500',
        textColor: 'text-amber-700 dark:text-amber-400',
        bgSoft: 'bg-amber-50 dark:bg-amber-950/40',
        Icon: AlertTriangle,
      };
    case 'critical':
      return {
        label: 'Crítico',
        barColor: 'bg-rose-500',
        textColor: 'text-rose-700 dark:text-rose-400',
        bgSoft: 'bg-rose-50 dark:bg-rose-950/40',
        Icon: AlertCircle,
      };
    case 'empty':
      return {
        label: 'Esgotado',
        barColor: 'bg-rose-600',
        textColor: 'text-rose-700 dark:text-rose-400',
        bgSoft: 'bg-rose-50 dark:bg-rose-950/40',
        Icon: XCircle,
      };
    default:
      return {
        label: 'Sem dados',
        barColor: 'bg-slate-400',
        textColor: 'text-slate-600 dark:text-slate-400',
        bgSoft: 'bg-slate-100 dark:bg-slate-800',
        Icon: HelpCircle,
      };
  }
}

export function StockProgressBar({
  percent,
  status,
  compact = false,
  showLabel = true,
}: {
  percent: number;
  status: StockHealthStatus;
  compact?: boolean;
  showLabel?: boolean;
}) {
  const meta = getStockStatusMeta(status);
  const clamped = Math.max(0, Math.min(100, percent));
  const isSurplus = percent > 100;

  return (
    <div className="w-full">
      <div className={`w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800 ${compact ? 'h-1.5' : 'h-2'}`}>
        <div
          className={`h-full rounded-full transition-all duration-300 ${meta.barColor}`}
          style={{ width: `${status === 'empty' ? 0 : clamped}%` }}
        />
      </div>
      {showLabel && (
        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
          <span className={`inline-flex items-center gap-1 font-medium ${meta.textColor}`}>
            <meta.Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{meta.label}</span>
          </span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {formatPercentBR(percent, 0)}
            {isSurplus ? ' (exced.)' : ''}
          </span>
        </div>
      )}
    </div>
  );
}

export function PriceTierText({
  tier,
  labelOverride,
}: {
  tier: 'cheap' | 'normal' | 'expensive' | 'none';
  labelOverride?: string;
}) {
  if (tier === 'cheap') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{labelOverride ?? 'Barato'}</span>
      </span>
    );
  }
  if (tier === 'normal') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{labelOverride ?? 'Normal'}</span>
      </span>
    );
  }
  if (tier === 'expensive') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 dark:text-rose-400">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{labelOverride ?? 'Caro'}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
      <HelpCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{labelOverride ?? 'Sem referência de preço'}</span>
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 mb-4">
        <Icon className="w-7 h-7" />
      </div>
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-slate-600 dark:text-slate-400">{description}</p>
      {(actionLabel || secondaryActionLabel) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 active:scale-[0.98] transition-all cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {secondaryActionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ToastBanner({
  toast,
  onClose,
}: {
  toast: { message: string; tone?: 'success' | 'warning' | 'error' | 'info' } | null;
  onClose: () => void;
}) {
  if (!toast) return null;
  const styles =
    toast.tone === 'error'
      ? 'bg-rose-700 text-white'
      : toast.tone === 'warning'
        ? 'bg-amber-600 text-white'
        : toast.tone === 'info'
          ? 'bg-slate-800 text-white dark:bg-slate-700'
          : 'bg-emerald-700 text-white';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md rounded-xl px-4 py-3 text-sm font-medium shadow-lg flex items-center justify-between gap-3 ${styles}`}
    >
      <span>{toast.message}</span>
      <button
        type="button"
        onClick={onClose}
        className="text-white/80 hover:text-white text-xs font-semibold shrink-0 min-h-[32px] px-2 cursor-pointer"
      >
        Fechar
      </button>
    </div>
  );
}

export function ModalShell({
  open,
  title,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
      <div className={`w-full ${maxWidth} max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200/80 dark:border-slate-800`}>
        <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-2.5 sm:hidden" />
        <div className="flex items-center justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 px-5 py-3.5 shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Fechar"
          >
            <XCircle className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="border-t border-slate-200/80 dark:border-slate-800 px-5 py-3.5 shrink-0 bg-slate-50/70 dark:bg-slate-900/90 rounded-b-2xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
