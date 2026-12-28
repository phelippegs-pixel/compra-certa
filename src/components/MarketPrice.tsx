import { useState } from 'react';
import type { Product, ShoppingListItem } from '../types/domain.ts';
import { formatBRL, formatQty, parseNumberBR } from '../lib/format.ts';
import { convertQuantity, defaultReferenceUnit } from '../lib/units.ts';
import { cents, lineCost } from '../lib/offers.ts';
import { editLine } from '../lib/cartChoices.ts';

export function MarketPrice({ item, product, report }: {
  item: ShoppingListItem;
  product?: Product;
  report: (message: string) => void;
}) {
  const stockUnit = item.unit;
  const reference = defaultReferenceUnit(stockUnit);
  const unitSize = convertQuantity(1, reference === '100 g' || reference === '100 ml' ? stockUnit : reference, stockUnit);
  const packSize = product && product.unit === stockUnit ? product.packageSize * (product.unitsPerPackage || 1) : 0;
  const modes = [{ id: 'total', size: item.quantity, label: 'Total de ' + formatQty(item.quantity, stockUnit) }];
  if (packSize > 0 && packSize !== item.quantity && packSize !== unitSize && Number.isInteger(item.quantity / packSize)) {
    modes.push({ id: 'pack', size: packSize, label: 'Por ' + formatQty(packSize, stockUnit) });
  }
  if (unitSize !== item.quantity) modes.push({ id: 'unit', size: unitSize, label: 'Por ' + reference });
  const [mode, setMode] = useState('total');
  const active = modes.find(m => m.id === mode) ?? modes[0];
  const [draft, setDraft] = useState<{ raw: string; before: ShoppingListItem; size: number }>();
  const confirmed = item.isPriceConfirmed && item.unitPrice;
  const display = confirmed ? String(Number((confirmed * active.size).toFixed(6))).replace('.', ',') : '';
  const estimated = lineCost(item);

  const submit = async () => {
    if (!draft) return;
    const { raw, before, size } = draft;
    const price = parseNumberBR(raw);
    setDraft(undefined);
    if (raw.trim() && (!(price > 0) || cents(price * before.quantity / size) <= 0)) {
      report('Confira o preço da etiqueta ou deixe o campo em branco.');
      return;
    }
    try {
      await editLine(before, {
        unitPrice: price ? price / size : undefined, isPriceConfirmed: Boolean(price),
        ...(price ? { checked: true, unavailable: false, deferred: false } : {}),
      });
    } catch (e) {
      report(e instanceof Error ? e.message : 'Não foi possível salvar o preço.');
    }
  };

  return <div className="grid grid-cols-[1.2fr_1fr] gap-2 items-center">
    <select aria-label="Medida do preço da etiqueta" value={active.id} onChange={e => setMode(e.target.value)}
      className="w-full min-w-0 min-h-11 rounded-xl px-2 text-sm bg-slate-100 dark:bg-slate-800">
      {modes.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>
    <input type="text" inputMode="decimal" value={draft?.raw ?? display}
      aria-label={'Preço de ' + (product?.name ?? item.customName ?? 'item') + ' em reais'}
      placeholder={estimated !== null && !confirmed ? 'Est. ' + formatBRL(estimated * active.size / item.quantity) : 'R$ da etiqueta'}
      onFocus={e => e.target.select()}
      onChange={e => setDraft({ before: draft?.before ?? item, size: draft?.size ?? active.size, raw: e.target.value })}
      onBlur={submit} onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(undefined);
      }}
      className="w-full min-w-0 min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-base tabular-nums placeholder:text-xs" />
  </div>;
}
