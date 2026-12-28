import { History, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_SETTINGS } from '../db/database.ts';
import { computePriceAnalytics, computeProductSummary } from '../lib/calculations.ts';
import { saveChoice, undoChange, type Change } from '../lib/cartChoices.ts';
import { formatBRL, formatQty } from '../lib/format.ts';
import { otherCheckedQuantity } from '../lib/offers.ts';
import type { Product } from '../types/domain.ts';
import { OfferPlanner, type Selection } from './OfferPlanner.tsx';

export function ComparatorScreen({
  linkedProduct, activeListId, onClearLinkedProduct, onOpenProductHistory, onToast,
}: {
  linkedProduct: Product | null;
  activeListId: string;
  onClearLinkedProduct: () => void;
  onOpenProductHistory: (product: Product) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [change, setChange] = useState<Change>();
  const [freeLine, setFreeLine] = useState<string>();
  const data = useLiveQuery(async () => {
    const lines = await db.shoppingListItems.where('listId').equals(activeListId).toArray();
    const id = linkedProduct?.id;
    if (!id) return { lines };
    const [product, settings, batches, movements, prices] = await Promise.all([
      db.products.get(id), db.settings.get('main'), db.stockBatches.where('productId').equals(id).toArray(),
      db.stockMovements.where('productId').equals(id).toArray(), db.priceRecords.where('productId').equals(id).toArray(),
    ]);
    if (!product) return { lines };
    return {
      lines, product,
      summary: computeProductSummary(product, batches, movements, settings ?? DEFAULT_SETTINGS),
      analytics: computePriceAnalytics(product, prices, settings ?? DEFAULT_SETTINGS),
    };
  }, [activeListId, linkedProduct?.id]);

  if (!data) return <p>Carregando opções…</p>;
  const { product, lines, summary, analytics } = data;
  const item = product ? lines.find(i => i.productId === product.id && !i.checked) ?? lines.find(i => i.productId === product.id)
    : lines.find(i => i.id === freeLine);
  const draftKey = 'cc:compare:' + activeListId + ':' + (product?.id ?? 'free');

  const apply = async (selection: Selection) => {
    const result = await saveChoice(activeListId, item, product, selection, false);
    if (!product) setFreeLine(result.after.id);
    setChange(result);
    onToast((item ? 'Escolha substituída. ' : 'Incluído na lista. ') + formatQty(selection.quantity, selection.unit) + ' por ' + formatBRL(selection.total));
  };
  const undo = async () => {
    if (!change) return;
    try {
      await undoChange(change);
      setFreeLine(change.before?.id);
      setChange(undefined);
      onToast('Alteração desfeita.');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Confira a lista atualizada.', 'warning');
    }
  };

  return <div className="space-y-4">
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Comparador de preços</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Compare o preço por medida e descubra quais embalagens levar. Funciona sem internet.</p>
    </div>
    {product && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <strong>{product.name}</strong>
      <button type="button" className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"
        onClick={() => onOpenProductHistory(product)}><History size={16} /> Histórico</button>
      <button type="button" className="underline" onClick={() => { setChange(undefined); onClearLinkedProduct(); }}>Desvincular</button>
    </div>}
    {item && <p className="text-sm">Na lista · {formatQty(item.quantity, item.unit)}. A próxima escolha substitui esta quantidade.</p>}
    {change && <button type="button" className="fixed left-1/2 -translate-x-1/2 bottom-24 lg:bottom-5 z-40 inline-flex items-center gap-2 bg-slate-900 text-white dark:bg-white dark:text-slate-950 px-4 py-3 rounded-xl shadow-lg text-sm"
      onClick={undo}><Undo2 size={16} /> Desfazer</button>}
    <OfferPlanner key={draftKey} product={product} item={item} summary={summary} analytics={analytics} draftKey={draftKey}
      checkedElsewhere={item ? otherCheckedQuantity(item, lines) : 0} onApply={apply}
      onNewComparison={() => setFreeLine(undefined)} />
  </div>;
}
