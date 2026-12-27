import { ArrowLeft, CheckCircle2, ClipboardCheck, ShoppingCart } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addToShoppingList, db, recordStockMovement } from '../db/database.ts';
import { computeProductSummary } from '../lib/calculations.ts';
import { formatBRL, formatQty } from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  Product,
  StockBatch,
  StockMovement,
  StorageLocation,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';

const PCT_STEPS = [100, 75, 50, 25, 10, 0];

export function PantryAuditScreen({
  products,
  categories,
  locations,
  batches,
  movements,
  settings,
  onBack,
  onToast,
}: {
  products: Product[];
  categories: Category[];
  locations: StorageLocation[];
  batches: StockBatch[];
  movements: StockMovement[];
  settings: AppSettings;
  onBack: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [selectedLocId, setSelectedLocId] = useState<string | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [results, setResults] = useState<
    Record<string, { action: 'ok' | 'more' | 'less' | 'empty' | 'skip'; newStock: number }>
  >({});
  const [finished, setFinished] = useState(false);

  const auditProducts = useMemo(() => {
    if (!selectedLocId) return [];
    if (selectedLocId === 'all') return products;
    return products.filter((p) => p.locationId === selectedLocId);
  }, [products, selectedLocId]);

  const currentProduct = auditProducts[currentIdx];
  const currentSummary = currentProduct
    ? computeProductSummary(currentProduct, batches, movements, settings)
    : null;
  const currentCategory = currentProduct
    ? categories.find((c) => c.id === currentProduct.categoryId)
    : undefined;

  const advance = (productId: string, action: 'ok' | 'more' | 'less' | 'empty' | 'skip', newStock: number) => {
    setResults((prev) => ({ ...prev, [productId]: { action, newStock } }));
    if (currentIdx + 1 >= auditProducts.length) {
      setFinished(true);
    } else {
      setCurrentIdx((i) => i + 1);
    }
  };

  const handleAction = async (action: 'ok' | 'more' | 'less' | 'empty' | 'skip', customPct?: number) => {
    if (!currentProduct || !currentSummary) return;
    let newStock = currentSummary.estimatedAvailableStock;

    if (customPct !== undefined) {
      const pack = currentProduct.packageSize > 0 ? currentProduct.packageSize : 1;
      newStock = Number(((pack * customPct) / 100).toFixed(2));
      await recordStockMovement({
        productId: currentProduct.id,
        quantityDelta: newStock - currentProduct.currentStock,
        setAbsoluteStock: newStock,
        type: 'correction',
        source: `Conferência rápida (${customPct}%)`,
        markChecked: true,
      });
      await db.products.update(currentProduct.id, { percentageLevel: customPct });
      advance(currentProduct.id, customPct === 0 ? 'empty' : 'ok', newStock);
      return;
    }

    if (action === 'ok') {
      await db.products.update(currentProduct.id, {
        lastCheckedDate: new Date().toISOString(),
        stockConfidence: 'confirmed',
      });
    } else if (action === 'more') {
      const step = currentProduct.packageSize > 0 ? Math.min(currentProduct.packageSize, 1) : 1;
      newStock = Number((currentProduct.currentStock + step).toFixed(2));
      await recordStockMovement({
        productId: currentProduct.id,
        quantityDelta: step,
        type: 'correction',
        source: 'Conferência: tenho mais',
        markChecked: true,
      });
    } else if (action === 'less') {
      const step = currentProduct.packageSize > 0 ? Math.min(currentProduct.packageSize, 1) : 1;
      newStock = Math.max(0, Number((currentProduct.currentStock - step).toFixed(2)));
      await recordStockMovement({
        productId: currentProduct.id,
        quantityDelta: newStock - currentProduct.currentStock,
        setAbsoluteStock: newStock,
        type: 'correction',
        source: 'Conferência: tenho menos',
        markChecked: true,
      });
    } else if (action === 'empty') {
      newStock = 0;
      await recordStockMovement({
        productId: currentProduct.id,
        quantityDelta: -currentProduct.currentStock,
        setAbsoluteStock: 0,
        type: 'correction',
        source: 'Conferência: acabou',
        markChecked: true,
      });
    }

    advance(currentProduct.id, action, newStock);
  };

  const summaryStats = useMemo(() => {
    const entries = Object.entries(results);
    const checked = entries.filter(([, r]) => r.action !== 'skip').length;
    const corrected = entries.filter(([, r]) => r.action === 'more' || r.action === 'less' || r.action === 'empty').length;
    const empty = entries.filter(([, r]) => r.action === 'empty').length;

    const restockCandidates = auditProducts.filter((p) => {
      const r = results[p.id];
      const stock = r ? r.newStock : p.currentStock;
      return stock <= 0 || (p.minStock > 0 && stock < p.minStock);
    });
    const restockCost = restockCandidates.reduce((s, p) => {
      const stock = results[p.id]?.newStock ?? p.currentStock;
      const needed = Math.max(0, (p.idealStock || p.minStock || 1) - stock);
      return s + needed * (p.lastPaidPrice || p.averageCost || 0);
    }, 0);

    return { checked, corrected, empty, restockCandidates, restockCost };
  }, [results, auditProducts]);

  const handleGenerateRestockList = async () => {
    const listId = settings.activeListId || 'list_principal';
    for (const p of summaryStats.restockCandidates) {
      const stock = results[p.id]?.newStock ?? p.currentStock;
      const needed = Math.max(1, (p.idealStock || p.minStock || 1) - stock);
      await addToShoppingList({
        listId,
        product: p,
        quantity: Number(needed.toFixed(2)),
        reason: 'Identificado na conferência da despensa',
      });
    }
    onToast(`${summaryStats.restockCandidates.length} item(ns) adicionados à lista de compras.`);
    onBack();
  };

  return (
    <div className="space-y-5 max-w-xl mx-auto">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" /> Voltar
        </button>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Conferir despensa</h1>
      </div>

      {!selectedLocId ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Escolha o local que deseja percorrer para confirmar ou corrigir rapidamente o que tem em casa.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedLocId('all');
              setCurrentIdx(0);
              setResults({});
              setFinished(false);
            }}
            className="w-full min-h-[54px] rounded-2xl bg-emerald-600 text-white px-5 flex items-center justify-between text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            <span>Toda a casa</span>
            <span className="font-mono tabular-nums">{products.length} itens</span>
          </button>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {locations.map((loc) => {
              const count = products.filter((p) => p.locationId === loc.id).length;
              return (
                <button
                  key={loc.id}
                  type="button"
                  disabled={count === 0}
                  onClick={() => {
                    setSelectedLocId(loc.id);
                    setCurrentIdx(0);
                    setResults({});
                    setFinished(false);
                  }}
                  className="min-h-[54px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-200 hover:border-emerald-500 disabled:opacity-40 cursor-pointer"
                >
                  <span>{loc.name}</span>
                  <span className="text-xs font-mono tabular-nums text-slate-500">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : finished || !currentProduct ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Conferência concluída</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Confira o resumo do estoque atualizado.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-xl font-bold font-mono tabular-nums">{summaryStats.checked}</p>
              <p className="text-xs text-slate-500">Conferidos</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-xl font-bold font-mono tabular-nums text-amber-600">{summaryStats.corrected}</p>
              <p className="text-xs text-slate-500">Corrigidos</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-xl font-bold font-mono tabular-nums text-rose-600">{summaryStats.empty}</p>
              <p className="text-xs text-slate-500">Esgotados</p>
            </div>
          </div>
          {summaryStats.restockCandidates.length > 0 && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-4 text-left text-sm">
              <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                {summaryStats.restockCandidates.length} produto(s) precisam de reposição
              </p>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5 tabular-nums">
                Custo estimado: {formatBRL(summaryStats.restockCost)}
              </p>
              <button
                type="button"
                onClick={handleGenerateRestockList}
                className="mt-3 w-full min-h-[46px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 cursor-pointer"
              >
                <ShoppingCart className="w-4 h-4" /> Gerar lista de reposição
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onBack}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Voltar à despensa
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Progress */}
          <div>
            <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <ClipboardCheck className="w-3.5 h-3.5" />
                Produto {currentIdx + 1} de {auditProducts.length}
              </span>
              <span>{Math.round(((currentIdx + 1) / auditProducts.length) * 100)}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-200"
                style={{ width: `${((currentIdx + 1) / auditProducts.length) * 100}%` }}
              />
            </div>
          </div>

          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <ProductThumbnail
              name={currentProduct.name}
              imageDataUrl={currentProduct.imageDataUrl}
              iconKey={currentCategory?.iconKey}
              size="full"
              className="h-44"
            />
            <div className="text-center">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {currentCategory?.name ?? 'Outros'}
              </p>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {currentProduct.name}
              </h2>
              <p className="mt-1 text-base font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                Estimado: {formatQty(currentSummary?.estimatedAvailableStock ?? 0, currentProduct.unit)}
              </p>
              {currentProduct.idealStock > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ideal: {formatQty(currentProduct.idealStock, currentProduct.unit)}
                </p>
              )}
            </div>

            {currentProduct.controlMethod === 'percentage' ? (
              <div className="grid grid-cols-3 gap-2">
                {PCT_STEPS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => handleAction('ok', pct)}
                    className="min-h-[48px] rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-emerald-600 hover:text-white transition-colors cursor-pointer"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleAction('ok')}
                  className="col-span-2 min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
                >
                  Quantidade correta
                </button>
                <button
                  type="button"
                  onClick={() => handleAction('more')}
                  className="min-h-[46px] rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Tenho mais
                </button>
                <button
                  type="button"
                  onClick={() => handleAction('less')}
                  className="min-h-[46px] rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Tenho menos
                </button>
                <button
                  type="button"
                  onClick={() => handleAction('empty')}
                  className="min-h-[46px] rounded-xl bg-rose-50 dark:bg-rose-950/40 text-sm font-semibold text-rose-700 dark:text-rose-400 cursor-pointer"
                >
                  Acabou
                </button>
                <button
                  type="button"
                  onClick={() => handleAction('skip')}
                  className="min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Pular
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
