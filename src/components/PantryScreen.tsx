import {
  ClipboardCheck,
  LayoutGrid,
  List,
  Minus,
  Package,
  Plus,
  ScanBarcode,
  Search,
  ShoppingCart,
  Star,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { db, recordStockMovement } from '../db/database.ts';
import { completeRestock, estimatedTotal } from './pantryActions.ts';
import { computeProductSummary } from '../lib/calculations.ts';
import { formatBRL, formatQty, normalizeText } from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  PantryGroupBy,
  Product,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  StorageLocation,
} from '../types/domain.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { EmptyState, StockProgressBar } from './UIComponents.tsx';

type StatusFilter =
  | 'all'
  | 'ok'
  | 'low'
  | 'empty'
  | 'expiring'
  | 'expired'
  | 'favorites'
  | 'unconfirmed'
  | 'in_list';

type SortOption =
  | 'name'
  | 'category'
  | 'stock_asc'
  | 'percent_asc'
  | 'days_asc'
  | 'expiry_asc'
  | 'value_desc'
  | 'updated_desc';

export function PantryScreen({
  initialFilter,
  products,
  categories,
  locations,
  batches,
  movements,
  activeListItems,
  settings,
  onSelectProduct,
  onAddProduct,
  onOpenAudit,
  onScanNotFound,
  onToast,
}: {
  initialFilter?: 'low' | 'empty' | 'expiring';
  products: Product[];
  categories: Category[];
  locations: StorageLocation[];
  batches: StockBatch[];
  movements: StockMovement[];
  activeListItems: ShoppingListItem[];
  settings: AppSettings;
  onSelectProduct: (product: Product) => void;
  onAddProduct: () => void;
  onOpenAudit: () => void;
  onScanNotFound: (barcode: string) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedLoc, setSelectedLoc] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialFilter ?? 'all');
  const [sortBy, setSortBy] = useState<SortOption>('name');
  const [scannerOpen, setScannerOpen] = useState(false);

  const listProductIds = useMemo(
    () => new Set(activeListItems.filter((i) => i.productId && !i.checked).map((i) => i.productId!)),
    [activeListItems],
  );

  const enriched = useMemo(
    () =>
      products.map((product) => ({
        product,
        summary: computeProductSummary(product, batches, movements, settings),
        category: categories.find((c) => c.id === product.categoryId),
        location: locations.find((l) => l.id === product.locationId),
      })),
    [products, batches, movements, settings, categories, locations],
  );

  const topStats = useMemo(() => {
    const okCount = enriched.filter((e) => e.summary.status === 'ok').length;
    const lowCount = enriched.filter((e) => e.summary.status === 'low' || e.summary.status === 'critical').length;
    const emptyCount = enriched.filter((e) => e.summary.status === 'empty').length;
    const expiringCount = enriched.filter(
      (e) => e.summary.daysToExpiry !== null && e.summary.daysToExpiry >= 0 && e.summary.daysToExpiry <= 15 && e.summary.availableStock > 0,
    ).length;
    const totalValue = estimatedTotal(enriched.filter((e) => e.summary.estimatedAvailableStock > 0).map((e) => e.summary.estimatedValue));
    const restockCost = estimatedTotal(enriched.filter((e) => e.summary.restockNeededQty > 0).map((e) => e.summary.restockEstimatedCost));
    return { okCount, lowCount, emptyCount, expiringCount, totalValue, restockCost };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = normalizeText(search);
    const list = enriched.filter(({ product, summary, category, location }) => {
      if (selectedLoc !== 'all' && product.locationId !== selectedLoc) return false;
      if (q) {
        const hay = normalizeText(
          `${product.name} ${product.brand ?? ''} ${product.barcode ?? ''} ${category?.name ?? ''} ${location?.name ?? ''}`,
        );
        if (!hay.includes(q)) return false;
      }
      switch (statusFilter) {
        case 'ok':
          return summary.status === 'ok';
        case 'low':
          return summary.status === 'low' || summary.status === 'critical';
        case 'empty':
          return summary.status === 'empty';
        case 'expiring':
          return summary.availableStock > 0 && summary.daysToExpiry !== null && summary.daysToExpiry >= 0 && summary.daysToExpiry <= 15;
        case 'expired':
          return summary.expiredStock > 0;
        case 'favorites':
          return product.isFavorite;
        case 'unconfirmed':
          return summary.status === 'unknown' || summary.isEstimated;
        case 'in_list':
          return listProductIds.has(product.id);
        default:
          return true;
      }
    });

    return list.sort((a, b) => {
      switch (sortBy) {
        case 'category':
          return (a.category?.name ?? '').localeCompare(b.category?.name ?? '', 'pt-BR');
        case 'stock_asc':
          return a.summary.estimatedAvailableStock - b.summary.estimatedAvailableStock;
        case 'percent_asc':
          return a.summary.percentOfIdeal - b.summary.percentOfIdeal;
        case 'days_asc':
          return (a.summary.daysRemaining ?? 9999) - (b.summary.daysRemaining ?? 9999);
        case 'expiry_asc':
          return (a.summary.nearestExpiryDate ?? '9999-12-31').localeCompare(
            b.summary.nearestExpiryDate ?? '9999-12-31',
          );
        case 'value_desc':
          return b.summary.estimatedValue - a.summary.estimatedValue;
        case 'updated_desc':
          return b.product.lastUpdatedAt.localeCompare(a.product.lastUpdatedAt);
        default:
          return a.product.name.localeCompare(b.product.name, 'pt-BR');
      }
    });
  }, [enriched, selectedLoc, search, statusFilter, sortBy, listProductIds]);

  const grouped = useMemo(() => {
    if (settings.pantryGroupBy === 'none') {
      return [{ key: 'all', title: '', items: filtered }];
    }
    const map = new Map<string, typeof filtered>();
    for (const item of filtered) {
      const k =
        settings.pantryGroupBy === 'category'
          ? item.category?.name ?? 'Outros'
          : item.location?.name ?? 'Outros';
      const arr = map.get(k) ?? [];
      arr.push(item);
      map.set(k, arr);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'))
      .map(([title, items]) => ({ key: title, title, items }));
  }, [filtered, settings.pantryGroupBy]);

  const toggleViewMode = async () => {
    const next = settings.pantryViewMode === 'cards' ? 'list' : 'cards';
    await db.settings.update('main', { pantryViewMode: next });
  };

  const setGroupBy = async (g: PantryGroupBy) => {
    await db.settings.update('main', { pantryGroupBy: g });
  };

  const quickAdjust = async (product: Product, dir: 1 | -1) => {
    const step =
      product.unit === 'g' || product.unit === 'ml'
        ? Math.min(product.packageSize || 100, 250)
        : product.unit === 'kg'
          ? 0.5
          : 1;
    await recordStockMovement({
      productId: product.id,
      quantityDelta: dir * step,
      type: dir > 0 ? 'correction' : 'consumption',
      source: 'Ajuste rápido na despensa',
      markChecked: true,
    });
  };

  const quickAddToList = async (product: Product, needed: number) => {
    const targetQty = needed || product.packageSize || 1;
    const count = await completeRestock(settings.activeListId || 'list_principal', [{
      product, targetQty, reason: 'Reposição rápida pela despensa',
    }]);
    onToast(count ? `${product.name} adicionado à lista.` : 'A lista já cobre o necessário.');
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Despensa virtual
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {products.length} produtos · Em casa: {topStats.totalValue} · Reposição: {topStats.restockCost}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenAudit}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4 text-emerald-600" />
            Conferir
          </button>
          <button
            type="button"
            onClick={onAddProduct}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Produto
          </button>
        </div>
      </div>

      {/* Top summary metrics */}
      <div className="grid grid-cols-4 gap-2 text-center">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 py-2.5 px-2">
          <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {topStats.okCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">OK</p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 py-2.5 px-2">
          <p className="text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {topStats.lowCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Baixo</p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 py-2.5 px-2">
          <p className="text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {topStats.emptyCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Esgot.</p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 py-2.5 px-2">
          <p className="text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {topStats.expiringCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Validade</p>
        </div>
      </div>

      {/* Search + Barcode + View toggle */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto, marca ou código..."
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-500 cursor-pointer"
          aria-label="Buscar por código de barras"
        >
          <ScanBarcode className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={toggleViewMode}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-500 cursor-pointer"
          aria-label={settings.pantryViewMode === 'cards' ? 'Mudar para lista compacta' : 'Mudar para cards'}
        >
          {settings.pantryViewMode === 'cards' ? <List className="w-5 h-5" /> : <LayoutGrid className="w-5 h-5" />}
        </button>
      </div>

      {/* Location filter bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setSelectedLoc('all')}
          className={`min-h-[38px] shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
            selectedLoc === 'all'
              ? 'bg-emerald-600 text-white'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Todos
        </button>
        {locations.map((loc) => (
          <button
            key={loc.id}
            type="button"
            onClick={() => setSelectedLoc(loc.id)}
            className={`min-h-[38px] shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
              selectedLoc === loc.id
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {loc.name}
          </button>
        ))}
      </div>

      {/* Secondary controls: Status filter, sort, group */}
      <div className="grid grid-cols-3 gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="Filtrar por situação"
          className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          <option value="all">Todos status</option>
          <option value="ok">Suficiente</option>
          <option value="low">Estoque baixo</option>
          <option value="empty">Esgotados</option>
          <option value="expiring">Próx. vencimento</option>
          <option value="expired">Vencidos</option>
          <option value="favorites">Favoritos</option>
          <option value="unconfirmed">Não confirmados</option>
          <option value="in_list">Na lista</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortOption)}
          aria-label="Ordenar por"
          className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          <option value="name">Nome</option>
          <option value="category">Categoria</option>
          <option value="percent_asc">Menor %</option>
          <option value="stock_asc">Menor qtd.</option>
          <option value="days_asc">Acaba antes</option>
          <option value="expiry_asc">Validade</option>
          <option value="value_desc">Maior valor</option>
          <option value="updated_desc">Atualizado</option>
        </select>
        <select
          value={settings.pantryGroupBy}
          onChange={(e) => setGroupBy(e.target.value as PantryGroupBy)}
          aria-label="Agrupar por"
          className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          <option value="none">Sem grupo</option>
          <option value="category">Por categoria</option>
          <option value="location">Por local</option>
        </select>
      </div>

      {/* Product Grid / List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={Package}
          title={products.length === 0 ? 'Nenhum produto cadastrado' : 'Nenhum produto encontrado'}
          description={
            products.length === 0
              ? 'Adicione os itens que você mantém em casa para acompanhar estoque, validade e consumo.'
              : 'Tente limpar a busca ou trocar os filtros selecionados.'
          }
          actionLabel="Cadastrar produto"
          onAction={onAddProduct}
        />
      ) : (
        <div className="space-y-6">
          {grouped.map((group) => (
            <div key={group.key}>
              {group.title && (
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2.5">
                  {group.title} · {group.items.length}
                </h2>
              )}

              {settings.pantryViewMode === 'cards' ? (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                  {group.items.map(({ product, summary, category }) => {
                    const expired = summary.expiredStock > 0;
                    const expiringSoon =
                      summary.daysToExpiry !== null && summary.daysToExpiry >= 0 && summary.daysToExpiry <= 7;
                    return (
                      <div
                        key={product.id}
                        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 flex flex-col justify-between shadow-xs hover:border-emerald-400 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectProduct(product)}
                          className="text-left w-full cursor-pointer"
                        >
                          <div className="relative">
                            <ProductThumbnail
                              name={product.name}
                              imageDataUrl={product.imageDataUrl}
                              iconKey={category?.iconKey}
                              size="full"
                              className="h-28 sm:h-32"
                            />
                            {product.isFavorite && (
                              <Star className="w-4 h-4 fill-amber-400 text-amber-400 absolute top-2 right-2 drop-shadow-xs" />
                            )}
                          </div>

                          <p className="mt-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight line-clamp-2">
                            {product.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {product.brand || category?.name || 'Outros'}
                          </p>

                          <p className="mt-2 text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {summary.status === 'unknown' ? 'A conferir' : formatQty(summary.estimatedAvailableStock, product.unit)}
                            {product.idealStock > 0 && ` de ${formatQty(product.idealStock, product.unit)}`}
                          </p>

                          <div className="mt-1.5">
                            <StockProgressBar percent={summary.percentOfIdeal} status={summary.status} compact />
                          </div>

                          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                            <p className="truncate">
                              {summary.status === 'unknown' ? 'Sem contagem' : summary.isEstimated ? 'Estimado' : 'Contado'}
                              {summary.daysRemaining !== null && ` · ~${Math.round(summary.daysRemaining)} d`}
                            </p>
                            {(expired || expiringSoon) && (
                              <p className={expired ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                                {expired ? 'Lote vencido' : `Vence em ${summary.daysToExpiry} d`}
                              </p>
                            )}
                          </div>
                        </button>

                        <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={() => quickAdjust(product, -1)}
                            disabled={summary.estimatedAvailableStock <= 0}
                            className="min-h-[38px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                            aria-label={`Diminuir ${product.name}`}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => quickAdjust(product, 1)}
                            className="min-h-[38px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                            aria-label={`Aumentar ${product.name}`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => quickAddToList(product, summary.restockNeededQty)}
                            className={`min-h-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                              listProductIds.has(product.id)
                                ? 'bg-emerald-600 text-white'
                                : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                            }`}
                            aria-label={`Adicionar ${product.name} à lista`}
                          >
                            <ShoppingCart className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {group.items.map(({ product, summary, category }) => (
                    <div key={product.id} className="p-3 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onSelectProduct(product)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <ProductThumbnail
                          name={product.name}
                          imageDataUrl={product.imageDataUrl}
                          iconKey={category?.iconKey}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {product.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {summary.status === 'unknown' ? 'A conferir' :
                              (summary.isEstimated ? 'Estimado ' : 'Contado ') + formatQty(summary.estimatedAvailableStock, product.unit)}
                            {summary.daysRemaining !== null ? ` · ~${Math.round(summary.daysRemaining)} d` : ''}
                          </p>
                          <div className="mt-1 max-w-[160px]">
                            <StockProgressBar percent={summary.percentOfIdeal} status={summary.status} compact showLabel={false} />
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => quickAddToList(product, summary.restockNeededQty)}
                        className={`min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl shrink-0 cursor-pointer ${
                          listProductIds.has(product.id)
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        }`}
                        aria-label={`Repor ${product.name}`}
                      >
                        <ShoppingCart className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
            const found = products.find((p) => p.barcode === code || p.linkedBarcodes?.includes(code));
          if (found) {
            onSelectProduct(found);
          } else {
            onScanNotFound(code);
          }
        }}
      />
    </div>
  );
}
