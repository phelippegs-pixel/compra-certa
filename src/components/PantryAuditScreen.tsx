import { ArrowLeft, CheckCircle2, ClipboardCheck, ShoppingCart } from 'lucide-react';
import { useMemo, useState } from 'react';
import { computeProductSummary, quickAuditProducts, remainingToBuy, restockTarget } from '../lib/calculations.ts';
import { formatQty, parseNumberBR } from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  Product,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  StorageLocation,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';

import { PackageCounter } from './PackageCounter.tsx';
import { completeRestock, confirmAvailableStock, estimatedTotal } from './pantryActions.ts';

export function PantryAuditScreen({
  quickAudit = false,
  activeListItems = [],
  products,
  categories,
  locations,
  batches,
  movements,
  settings,
  onBack,
  onToast,
}: {
  quickAudit?: boolean;
  activeListItems?: ShoppingListItem[];
  products: Product[];
  categories: Category[];
  locations: StorageLocation[];
  batches: StockBatch[];
  movements: StockMovement[];
  settings: AppSettings;
  onBack: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  // A fixed order keeps the next product in view when a live stock update resolves an uncertainty.
  const [auditIds, setAuditIds] = useState<string[] | null>(() => quickAudit ?
    quickAuditProducts(products, batches, movements, settings, activeListItems).map((p) => p.id) : null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [countInput, setCountInput] = useState('');
  const [results, setResults] = useState<Record<string, { available: number; changed: boolean }>>({});

  const auditProducts = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    return (auditIds ?? []).map((id) => byId.get(id)).filter((p): p is Product => !!p);
  }, [products, auditIds]);
  const currentProduct = auditProducts[currentIdx];
  const currentSummary = currentProduct
    ? computeProductSummary(currentProduct, batches, movements, settings)
    : null;
  const currentCategory = categories.find((c) => c.id === currentProduct?.categoryId);

  const advance = () => {
    setCountInput('');
    setCurrentIdx((i) => i + 1);
  };

  const confirm = async (available: number) => {
    if (!currentProduct || !currentSummary || saving) return;
    setSaving(true);
    try {
      const movement = await confirmAvailableStock(currentProduct, currentSummary, available, 'Conferência rápida');
      if (!movement) throw new Error('Produto indisponível');
      const changed = currentSummary.status === 'unknown' || available !== currentSummary.estimatedAvailableStock;
      setResults((prev) => ({ ...prev, [currentProduct.id]: { available, changed } }));
      advance();
    } catch {
      onToast('Não foi possível salvar a contagem. Tente de novo.', 'error');
    } finally { setSaving(false); }
  };

  const summaryStats = useMemo(() => {
    const entries = Object.values(results);
    const checked = entries.length;
    const corrected = entries.filter((r) => r.changed).length;
    const empty = entries.filter((r) => r.available === 0).length;
    const restockCandidates = auditProducts.flatMap((product) => {
      const result = results[product.id];
      if (!result || !product.autoReplenish) return [];
      const targetQty = restockTarget(product, result.available);
      const needed = remainingToBuy(product, targetQty, activeListItems);
      if (needed <= 0) return [];
      const cost = needed * (product.lastPaidPrice || product.averageCost || 0);
      return [{ product, targetQty, needed, cost, reason: 'Conferência da despensa' }];
    });
    const restockCost = estimatedTotal(restockCandidates.map((c) => c.cost));
    return { checked, corrected, empty, restockCandidates, restockCost };
  }, [results, auditProducts, activeListItems]);

  const handleGenerateRestockList = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const added = await completeRestock(settings.activeListId || 'list_principal', summaryStats.restockCandidates);
      onToast(added ? `${added} produto(s) atualizados na lista.` : 'A lista já cobre o necessário.');
      onBack();
    } catch {
      onToast('A lista não foi atualizada. Tente novamente.', 'error');
    } finally { setSaving(false); }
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
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          {quickAudit ? 'Antes de sair' : 'Conferir despensa'}
        </h1>
      </div>

      {!auditIds ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Escolha o local que deseja percorrer para confirmar ou corrigir rapidamente o que tem em casa.
          </p>
          <button
            type="button"
            onClick={() => setAuditIds(products.map((p) => p.id))}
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
                  onClick={() => setAuditIds(products.filter((p) => p.locationId === loc.id).map((p) => p.id))}
                  className="min-h-[54px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-200 hover:border-emerald-500 disabled:opacity-40 cursor-pointer"
                >
                  <span>{loc.name}</span>
                  <span className="text-xs font-mono tabular-nums text-slate-500">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : !currentProduct || !currentSummary ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Conferência concluída</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {summaryStats.restockCandidates.length > 0 ? 'Confira o que ainda falta para a lista.' :
                'Nenhuma reposição pendente entre os itens conferidos.'}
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
                Estimativa: {summaryStats.restockCost}
              </p>
              <ul className="mt-2 space-y-1 text-xs">
                {summaryStats.restockCandidates.map(({ product, needed }) => (
                  <li key={product.id} className="flex justify-between gap-2">
                    <span>{product.name}</span><span>+{formatQty(needed, product.unit)}</span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={handleGenerateRestockList}
                disabled={saving}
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
                {locations.find((loc) => loc.id === currentProduct.locationId)?.name ?? currentCategory?.name ?? 'Outros'}
              </p>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {currentProduct.name}
              </h2>
              <p className="mt-1 text-base font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {currentSummary.status === 'unknown' ? 'Quanto tem em casa?' :
                  (currentSummary.isEstimated ? 'Estimado ' : 'Contado ') + formatQty(currentSummary.estimatedAvailableStock, currentProduct.unit)}
              </p>
              {currentSummary.expiredStock > 0 && (
                <p className="text-xs text-rose-600 dark:text-rose-300">
                  Não conte os {formatQty(currentSummary.expiredStock, currentProduct.unit)} vencidos.
                </p>
              )}
              {currentProduct.idealStock > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ideal: {formatQty(currentProduct.idealStock, currentProduct.unit)}
                </p>
              )}
            </div>

            {currentProduct.controlMethod === 'percentage' ? (
              <PackageCounter key={currentProduct.id} product={currentProduct}
                available={currentSummary.availableStock} onConfirm={confirm} disabled={saving} />
            ) : (
              <fieldset disabled={saving} className="space-y-2">
                {currentProduct.controlMethod === 'binary' ? (
                  <button type="button" onClick={() => confirm(currentProduct.idealStock || 1)}
                    className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white font-semibold">Tenho em casa</button>
                ) : (
                  <>
                    {currentSummary.status !== 'unknown' && !countInput && (
                      <button type="button" onClick={() => confirm(currentSummary.estimatedAvailableStock)}
                        className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white font-semibold">
                        Quantidade correta
                      </button>
                    )}
                    <form className="flex items-center gap-2" onSubmit={(event) => {
                      event.preventDefault();
                      if (/^\d+(?:[.,]\d+)?$/.test(countInput.trim())) confirm(parseNumberBR(countInput));
                    }}>
                      <input type="text" inputMode="decimal" value={countInput} onChange={(event) => setCountInput(event.target.value)}
                        aria-label={`Quantidade disponível em ${currentProduct.unit}`}
                        placeholder={`Quantidade em ${currentProduct.unit}`}
                        className="flex-1 min-w-0 min-h-[46px] bg-transparent rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-sm" />
                      <button type="submit" disabled={!/^\d+(?:[.,]\d+)?$/.test(countInput.trim())}
                        className="min-h-[46px] rounded-xl px-4 text-sm font-semibold bg-emerald-700 text-white disabled:opacity-40">
                        Confirmar
                      </button>
                    </form>
                  </>
                )}
                <button type="button" onClick={() => confirm(0)}
                  className="w-full min-h-[46px] rounded-xl text-sm font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
                  Acabou
                </button>
              </fieldset>
            )}
            <button type="button" onClick={advance} disabled={saving}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm">Pular</button>
          </div>
        </div>
      )}
    </div>
  );
}
