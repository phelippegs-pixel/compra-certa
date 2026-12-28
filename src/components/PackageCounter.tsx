import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { stockFromPackages, splitPackages } from '../lib/calculations.ts';
import { formatQty } from '../lib/format.ts';
import type { Product } from '../types/domain.ts';

export function PackageCounter({
  product, available, onConfirm, disabled,
}: {
  product: Product;
  available: number;
  onConfirm: (quantity: number) => Promise<void>;
  disabled?: boolean;
}) {
  const size = product.packageSize || 1;
  const initial = splitPackages(available, size);
  const [closed, setClosed] = useState(initial.closed);
  const [pct, setPct] = useState(initial.pct);
  const [saving, setSaving] = useState(false);
  const total = stockFromPackages(closed, size, pct);
  const levels = [0, 10, 25, 50, 75, 100];
  if (!levels.includes(initial.pct)) levels.push(initial.pct);
  return (
    <fieldset disabled={disabled || saving} className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>Fechadas de {formatQty(size, product.unit)}</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Uma embalagem fechada a menos"
            disabled={closed === 0} onClick={() => setClosed(closed - 1)}
            className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 disabled:opacity-40">
            <Minus size={18} />
          </button>
          <span className="min-w-6 text-center font-semibold tabular-nums">{closed}</span>
          <button type="button" aria-label="Uma embalagem fechada a mais"
            onClick={() => setClosed(closed + 1)} className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800">
            <Plus size={18} />
          </button>
        </div>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300">Quanto resta na aberta? Marque 0% se não houver nenhuma.</p>
      <div className="grid grid-cols-3 sm:flex gap-2">
        {levels.sort((a, b) => a - b).map((level) => (
          <button key={level} type="button" aria-pressed={level === pct} onClick={() => setPct(level)}
            className={'flex-1 min-h-[44px] rounded-xl text-sm font-semibold ' + (level === pct
              ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800')}>
            {level.toLocaleString('pt-BR')}%
          </button>
        ))}
      </div>
      <button type="button" className="w-full min-h-[46px] rounded-xl text-white bg-emerald-700 font-semibold"
        onClick={async () => {
          setSaving(true);
          try { await onConfirm(total); } finally { setSaving(false); }
        }}>
        Confirmar {formatQty(total, product.unit)}
      </button>
    </fieldset>
  );
}
