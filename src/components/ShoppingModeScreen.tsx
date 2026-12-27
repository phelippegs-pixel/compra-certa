import {
  ArrowLeft,
  Ban,
  Check,
  Eye,
  EyeOff,
  Scale,
  Smartphone,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { db, finalizeShoppingSession } from '../db/database.ts';
import { computePriceAnalytics } from '../lib/calculations.ts';
import {
  currentMonthKey,
  formatBRL,
  formatQty,
  formatUnitPriceBRL,
  parseNumberBR,
} from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  MonthlyBudget,
  PriceRecord,
  Product,
  Purchase,
  ShoppingListItem,
  Supermarket,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { ModalShell, PriceTierText } from './UIComponents.tsx';

export function ShoppingModeScreen({
  listId,
  items,
  products,
  categories,
  supermarkets,
  priceRecords,
  purchases,
  monthlyBudgets,
  settings,
  onBack,
  onCompareProduct,
  onFinished,
  onToast,
}: {
  listId: string;
  items: ShoppingListItem[];
  products: Product[];
  categories: Category[];
  supermarkets: Supermarket[];
  priceRecords: PriceRecord[];
  purchases: Purchase[];
  monthlyBudgets: MonthlyBudget[];
  settings: AppSettings;
  onBack: () => void;
  onCompareProduct: (product: Product) => void;
  onFinished: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [selectedMarketId, setSelectedMarketId] = useState(supermarkets[0]?.id ?? '');
  const [customMarketName, setCustomMarketName] = useState('');
  const [hideChecked, setHideChecked] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [keepUnavailable, setKeepUnavailable] = useState(true);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    return () => {
      wakeLockRef.current?.release().catch(() => undefined);
    };
  }, []);

  const toggleWakeLock = async () => {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (wakeLockActive) {
      await wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      setWakeLockActive(false);
      onToast('Bloqueio de tela liberado.', 'info');
      return;
    }
    if (!nav.wakeLock) {
      onToast('Este navegador não suporta manter a tela ligada automaticamente.', 'warning');
      return;
    }
    try {
      wakeLockRef.current = await nav.wakeLock.request('screen');
      setWakeLockActive(true);
      onToast('Tela mantida ligada durante as compras!');
    } catch {
      onToast('Não foi possível manter a tela ligada.', 'warning');
    }
  };

  const listItems = useMemo(
    () => items.filter((i) => i.listId === listId),
    [items, listId],
  );

  const visibleItems = useMemo(
    () => (hideChecked ? listItems.filter((i) => !i.checked && !i.unavailable) : listItems),
    [listItems, hideChecked],
  );

  const grouped = useMemo(() => {
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const map = new Map<string, ShoppingListItem[]>();
    for (const item of visibleItems) {
      const arr = map.get(item.categoryId) ?? [];
      arr.push(item);
      map.set(item.categoryId, arr);
    }
    return [...map.entries()]
      .sort((a, b) => (catMap.get(a[0])?.aisleOrder ?? 99) - (catMap.get(b[0])?.aisleOrder ?? 99))
      .map(([cid, gItems]) => ({ category: catMap.get(cid), items: gItems }));
  }, [visibleItems, categories]);

  const stats = useMemo(() => {
    const bought = listItems.filter((i) => i.checked && !i.unavailable);
    const pending = listItems.filter((i) => !i.checked && !i.unavailable);

    const confirmedTotal = bought.reduce(
      (s, i) => s + (i.isPriceConfirmed && i.unitPrice ? i.unitPrice * i.quantity : 0),
      0,
    );
    const boughtEstimatedTotal = bought.reduce(
      (s, i) => s + (!i.isPriceConfirmed ? (i.estimatedUnitPrice ?? 0) * i.quantity : 0),
      0,
    );
    const remainingEstimatedTotal = pending.reduce(
      (s, i) => s + (i.estimatedUnitPrice ?? 0) * i.quantity,
      0,
    );

    const monthKey = currentMonthKey();
    const spentMonth = purchases
      .filter((p) => p.purchaseDate.startsWith(monthKey))
      .reduce((s, p) => s + p.totalAmount, 0);
    const budget = monthlyBudgets.find((b) => b.monthKey === monthKey)?.amount ?? settings.defaultBudget;

    return {
      boughtCount: bought.length,
      pendingCount: pending.length,
      confirmedTotal,
      boughtEstimatedTotal,
      remainingEstimatedTotal,
      projectedTotal: confirmedTotal + boughtEstimatedTotal + remainingEstimatedTotal,
      budgetRemaining: budget - spentMonth - confirmedTotal - boughtEstimatedTotal,
    };
  }, [listItems, purchases, monthlyBudgets, settings.defaultBudget]);

  const progressPct =
    listItems.length > 0 ? Math.round(((listItems.length - stats.pendingCount) / listItems.length) * 100) : 0;

  const handleToggleCheck = async (item: ShoppingListItem) => {
    await db.shoppingListItems.update(item.id, {
      checked: !item.checked,
      unavailable: false,
    });
  };

  const handlePriceInput = async (item: ShoppingListItem, raw: string) => {
    const num = parseNumberBR(raw);
    if (!raw.trim()) {
      await db.shoppingListItems.update(item.id, {
        unitPrice: undefined,
        isPriceConfirmed: false,
      });
      return;
    }
    await db.shoppingListItems.update(item.id, {
      unitPrice: num > 0 ? num : undefined,
      isPriceConfirmed: num > 0,
      checked: num > 0 ? true : item.checked,
    });
  };

  const handleFinish = async () => {
    const market = supermarkets.find((m) => m.id === selectedMarketId);
    const name = market?.name || customMarketName.trim() || 'Supermercado';
    await finalizeShoppingSession({
      listId,
      supermarketId: market?.id,
      supermarketName: name,
      keepUnavailableInList: keepUnavailable,
    });
    setFinishModalOpen(false);
    onToast('Compra finalizada! Estoque e preços reais atualizados.');
    onFinished();
  };

  return (
    <div className="space-y-4 pb-24">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" /> Sair
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleWakeLock}
            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-medium cursor-pointer ${
              wakeLockActive
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            {wakeLockActive ? 'Tela ativa' : 'Manter ligada'}
          </button>
          <button
            type="button"
            onClick={() => setHideChecked((v) => !v)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
            aria-label={hideChecked ? 'Mostrar comprados' : 'Ocultar comprados'}
          >
            {hideChecked ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Top Cart Summary */}
      <div className="rounded-2xl bg-slate-900 dark:bg-slate-900 text-white p-4 space-y-3 border border-slate-800">
        <div className="flex items-center justify-between gap-3">
          <select
            value={selectedMarketId}
            onChange={(e) => setSelectedMarketId(e.target.value)}
            className="bg-slate-800 text-white text-xs font-semibold rounded-lg px-2.5 py-2 border border-slate-700"
          >
            <option value="">Outro supermercado</option>
            {supermarkets.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <span className="text-xs font-mono tabular-nums text-slate-300">
            {stats.boughtCount} comprados · {stats.pendingCount} pendentes
          </span>
        </div>

        <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
          <div className="h-full bg-emerald-400 transition-all duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <p className="text-slate-400">Confirmado</p>
            <p className="font-mono font-bold text-sm tabular-nums text-emerald-400">
              {formatBRL(stats.confirmedTotal)}
            </p>
          </div>
          <div>
            <p className="text-slate-400">Estimado</p>
            <p className="font-mono font-bold text-sm tabular-nums text-amber-300">
              {formatBRL(stats.boughtEstimatedTotal + stats.remainingEstimatedTotal)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-slate-400">Orç. livre</p>
            <p className={`font-mono font-bold text-sm tabular-nums ${stats.budgetRemaining < 0 ? 'text-rose-400' : 'text-white'}`}>
              {formatBRL(stats.budgetRemaining)}
            </p>
          </div>
        </div>
      </div>

      {/* Items by aisle/category */}
      <div className="space-y-4">
        {grouped.map(({ category, items: gItems }) => (
          <section key={category?.id ?? 'outros'} className="space-y-2">
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">
              {category?.name ?? 'Outros'}
            </h2>
            {gItems.map((item) => {
              const p = item.productId ? products.find((x) => x.id === item.productId) : undefined;
              const analytics = p ? computePriceAnalytics(p, priceRecords, settings) : null;
              const tier =
                analytics && item.isPriceConfirmed && item.unitPrice
                  ? analytics.classify(item.unitPrice)
                  : 'none';

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl p-3.5 border transition-colors bg-white dark:bg-slate-900 ${
                    item.checked
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : item.unavailable
                        ? 'border-slate-200 dark:border-slate-800 opacity-60'
                        : 'border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => handleToggleCheck(item)}
                      className={`h-11 w-11 rounded-xl border-2 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        item.checked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      aria-label={item.checked ? 'Desmarcar' : 'Marcar como comprado'}
                    >
                      {item.checked && <Check className="w-6 h-6" />}
                    </button>

                    <ProductThumbnail
                      name={p?.name ?? item.customName ?? 'Item'}
                      imageDataUrl={p?.imageDataUrl}
                      iconKey={category?.iconKey}
                      size="sm"
                    />

                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-semibold ${item.checked ? 'line-through text-slate-500' : 'text-slate-900 dark:text-slate-100'}`}>
                        {p?.name ?? item.customName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Comprar: <strong>{formatQty(item.quantity, item.unit)}</strong>
                        {p ? ` · Em casa: ${formatQty(p.currentStock, p.unit)}` : ''}
                      </p>
                      {analytics && analytics.cheapLimit && analytics.expensiveLimit && (
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Barato até {formatUnitPriceBRL(analytics.cheapLimit, analytics.normalizedUnit)} · Caro acima de {formatUnitPriceBRL(analytics.expensiveLimit, analytics.normalizedUnit)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Price entry + actions */}
                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
                    <div className="flex-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        defaultValue={item.unitPrice ? String(item.unitPrice).replace('.', ',') : ''}
                        onBlur={(e) => handlePriceInput(item, e.target.value)}
                        placeholder={
                          item.estimatedUnitPrice
                            ? `Preço/${item.unit} (est. ${formatBRL(item.estimatedUnitPrice)})`
                            : `Preço por ${item.unit} (opcional)`
                        }
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                      />
                      {item.isPriceConfirmed && tier !== 'none' && (
                        <div className="mt-1">
                          <PriceTierText tier={tier} />
                        </div>
                      )}
                    </div>
                    {p && (
                      <button
                        type="button"
                        onClick={() => onCompareProduct(p)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                        aria-label="Comparar embalagens"
                      >
                        <Scale className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        db.shoppingListItems.update(item.id, {
                          unavailable: !item.unavailable,
                          checked: false,
                        })
                      }
                      className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl cursor-pointer ${
                        item.unavailable
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                      aria-label="Marcar como indisponível"
                    >
                      <Ban className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>

      {/* Bottom sticky finalize button */}
      <div className="fixed bottom-18 lg:bottom-4 left-0 right-0 px-4 z-30 pointer-events-none">
        <div className="max-w-lg mx-auto pointer-events-auto">
          <button
            type="button"
            onClick={() => setFinishModalOpen(true)}
            className="w-full min-h-[50px] rounded-2xl bg-emerald-600 text-white font-semibold text-sm shadow-lg hover:bg-emerald-700 cursor-pointer"
          >
            Finalizar compras ({stats.boughtCount} item(ns))
          </button>
        </div>
      </div>

      <ModalShell
        open={finishModalOpen}
        title="Finalizar compras"
        onClose={() => setFinishModalOpen(false)}
        footer={
          <button
            type="button"
            onClick={handleFinish}
            className="w-full min-h-[46px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            Confirmar e atualizar estoque
          </button>
        }
      >
        <div className="space-y-4 text-sm">
          <p className="text-slate-600 dark:text-slate-300">
            Serão adicionados ao estoque <strong>{stats.boughtCount}</strong> produto(s). Somente preços confirmados entrarão no histórico real de preços.
          </p>
          {!selectedMarketId && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nome do supermercado
              </label>
              <input
                type="text"
                value={customMarketName}
                onChange={(e) => setCustomMarketName(e.target.value)}
                placeholder="Ex.: Mercado da esquina"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
          )}
          <label className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={keepUnavailable}
              onChange={(e) => setKeepUnavailable(e.target.checked)}
              className="w-4 h-4 accent-emerald-600"
            />
            Manter itens não comprados / em falta na lista
          </label>
        </div>
      </ModalShell>
    </div>
  );
}
