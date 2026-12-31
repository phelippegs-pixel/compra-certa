import { BrandPanel } from './Brands.tsx';
import { LinkStock } from './LinkStock.tsx';
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  Check,
  Edit3,
  Minus,
  Plus,
  RotateCcw,
  Scale,
  ShoppingCart,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addPriceRecord,
  db,
  recordStockMovement,
  reverseStockMovement,
} from '../db/database.ts';
import {
  buildPurchaseRecommendation,
  computePriceAnalytics,
  computeProductSummary,
  getProductUnitCost,
} from '../lib/calculations.ts';
import {
  createId,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  formatNumberBR,
  formatQty,
  formatUnitPriceBRL,
  parseNumberBR,
} from '../lib/format.ts';
import { convertQuantity } from '../lib/units.ts';
import type {
  AppSettings,
  Category,
  MovementType,
  PriceRecord,
  Product,
  StockBatch,
  StockMovement,
  StorageLocation,
  Supermarket,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { PackageCounter } from './PackageCounter.tsx';
import { completeRestock, confirmAvailableStock } from './pantryActions.ts';
import { ModalShell, PriceTierText, StockProgressBar } from './UIComponents.tsx';

const MOV_LABELS: Record<MovementType, string> = {
  purchase: 'Compra',
  consumption: 'Consumo',
  correction: 'Correção',
  discard: 'Descarte / perda',
  transfer: 'Transferência',
  initial: 'Estoque inicial',
  reversal: 'Estorno',
};

const CONFIDENCE_LABELS = {
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
  insufficient: 'Dados insuficientes',
};

export function ProductDetailView({
  product,
  categories,
  locations,
  supermarkets,
  batches,
  movements,
  priceRecords,
  settings,
  onBack,
  onEdit,
  onCompare,
  onToast,
}: {
  product: Product;
  categories: Category[];
  locations: StorageLocation[];
  supermarkets: Supermarket[];
  batches: StockBatch[];
  movements: StockMovement[];
  priceRecords: PriceRecord[];
  settings: AppSettings;
  onBack: () => void;
  onEdit: (product: Product) => void;
  onCompare: (product: Product) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [actionModal, setActionModal] = useState<
    null | 'add' | 'consume' | 'correct' | 'discard' | 'batch' | 'transfer' | 'price'
  >(null);
  const [qtyInput, setQtyInput] = useState('1');
  const [priceInput, setPriceInput] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [targetLocId, setTargetLocId] = useState(product.locationId);
  const [selectedMarketId, setSelectedMarketId] = useState(supermarkets[0]?.id ?? '');
  const [obsOnly, setObsOnly] = useState(true);

  const category = categories.find((c) => c.id === product.categoryId);
  const location = locations.find((l) => l.id === product.locationId);
  const summary = useMemo(
    () => computeProductSummary(product, batches, movements, settings),
    [product, batches, movements, settings],
  );
  const analytics = useMemo(
    () => computePriceAnalytics(product, priceRecords, settings),
    [product, priceRecords, settings],
  );
  const recommendation = useMemo(
    () => buildPurchaseRecommendation(product, summary, analytics),
    [product, summary, analytics],
  );

  const productBatches = useMemo(
    () =>
      batches
        .filter((b) => b.productId === product.id)
        .sort((a, b) => (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31')),
    [batches, product.id],
  );

  const productMovs = useMemo(
    () =>
      movements
        .filter((m) => m.productId === product.id)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, 20),
    [movements, product.id],
  );

  const stockChartData = useMemo(() => {
    return [...movements]
      .filter((m) => m.productId === product.id)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .slice(-16)
      .map((m) => ({
        date: formatDateBR(m.timestamp).slice(0, 5),
        estoque: Number(m.newStock.toFixed(2)),
      }));
  }, [movements, product.id]);

  const priceChartData = useMemo(() => {
    return [...priceRecords]
      .filter((r) => r.productId === product.id)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => ({
        date: formatDateBR(r.date).slice(0, 5),
        preco: Number(r.normalizedPrice.toFixed(4)),
        mercado: r.supermarketName,
      }));
  }, [priceRecords, product.id]);

  const handleToggleFavorite = async () => {
    await db.products.update(product.id, { isFavorite: !product.isFavorite });
    onToast(!product.isFavorite ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.', 'info');
  };

  const handleAddToList = async () => {
    const targetQty = summary.restockNeededQty || product.packageSize || 1;
    const count = await completeRestock(settings.activeListId || 'list_principal', [{
      product, targetQty, reason: 'Adicionado pela tela do produto',
    }]);
    onToast(count ? 'Lista atualizada.' : 'A lista já cobre o necessário.');
  };

  const handleCount = async (qty: number, reason: string) => {
    try {
      await confirmAvailableStock(product, summary, qty, reason);
      onToast(`Disponível agora: ${formatQty(qty, product.unit)}.`);
    } catch {
      onToast('Não foi possível confirmar a quantidade. Tente de novo.', 'error');
    }
  };

  const handleMarkEmpty = () => handleCount(0, 'Acabou antes do previsto');

  const handleBinarySet = (hasIt: boolean) =>
    handleCount(hasIt ? Math.max(1, product.idealStock || 1) : 0, hasIt ? 'Tenho em casa' : 'Acabou');

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = parseNumberBR(qtyInput);
    const price = parseNumberBR(priceInput);

    if (actionModal === 'add' && qty > 0) {
      await recordStockMovement({
        productId: product.id,
        quantityDelta: qty,
        type: 'purchase',
        source: 'Adição manual de estoque',
        unitPrice: price > 0 ? price : undefined,
        expiryDate: dateInput || undefined,
      });
      onToast(`+${formatQty(qty, product.unit)} adicionados ao estoque.`);
    } else if (actionModal === 'consume' && qty > 0) {
      await recordStockMovement({
        productId: product.id,
        quantityDelta: -qty,
        type: 'consumption',
        source: 'Consumo registrado',
      });
      onToast(`Consumo de ${formatQty(qty, product.unit)} registrado.`);
    } else if (actionModal === 'correct' && qty >= 0) {
      if (!/^\d+(?:[.,]\d+)?$/.test(qtyInput.trim())) {
        onToast('Informe uma quantidade válida.', 'warning');
        return;
      }
      await confirmAvailableStock(product, summary, qty, 'Conferência manual');
      onToast('Estoque atualizado.');
    } else if (actionModal === 'discard' && qty > 0) {
      await recordStockMovement({
        productId: product.id,
        quantityDelta: -qty,
        type: 'discard',
        source: 'Descarte / perda',
        unitPrice: product.averageCost || product.lastPaidPrice,
        notes: 'Produto vencido ou avariado',
      });
      onToast(`Perda de ${formatQty(qty, product.unit)} registrada.`, 'warning');
    } else if (actionModal === 'batch' && qty > 0 && dateInput) {
      await db.stockBatches.put({
        id: createId('batch'),
        productId: product.id,
        quantity: qty,
        expiryDate: dateInput,
        unitCost: product.averageCost || product.lastPaidPrice,
        createdAt: new Date().toISOString(),
      });
      await db.products.update(product.id, { expiryDate: dateInput });
      onToast('Lote com validade cadastrado.');
    } else if (actionModal === 'transfer') {
      const oldName = location?.name ?? 'anterior';
      const newLoc = locations.find((l) => l.id === targetLocId);
      await db.products.update(product.id, {
        locationId: targetLocId,
        lastUpdatedAt: new Date().toISOString(),
      });
      await db.stockMovements.put({
        id: createId('mov'),
        idempotencyKey: createId('tr'),
        productId: product.id,
        timestamp: new Date().toISOString(),
        quantityDelta: 0,
        unit: product.unit,
        type: 'transfer',
        source: `Transferido de ${oldName} para ${newLoc?.name ?? 'outro local'}`,
        previousStock: product.currentStock,
        newStock: product.currentStock,
      });
      onToast(`Transferido para ${newLoc?.name ?? 'novo local'}.`);
    } else if (actionModal === 'price' && price > 0 && qty > 0) {
      const market = supermarkets.find((m) => m.id === selectedMarketId);
      await addPriceRecord({
        productId: product.id,
        supermarketId: market?.id,
        supermarketName: market?.name ?? 'Observado',
        brand: product.brand,
        pricePaid: price,
        packageSize: qty,
        unit: product.unit,
        sourceType: obsOnly ? 'observed' : 'paid',
      });
      onToast(obsOnly ? 'Preço observado salvo no histórico.' : 'Preço pago salvo no histórico.');
    }

    setActionModal(null);
    setQtyInput('1');
    setPriceInput('');
    setDateInput('');
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" />
          Voltar
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleToggleFavorite}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Favoritar"
          >
            <Star
              className={`w-5 h-5 ${product.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={() => onEdit(product)}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Edit3 className="w-4 h-4" />
            Editar
          </button>
        </div>
      </div>

      {/* Hero card */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs">
        <div className="flex flex-col sm:flex-row gap-5">
          <ProductThumbnail
            name={product.name}
            imageDataUrl={product.imageDataUrl}
            iconKey={category?.iconKey}
            size="lg"
            className="sm:w-32 sm:h-32"
          />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {category?.name ?? 'Outros'} · {location?.name ?? 'Sem local'}
              {product.brand ? ` · ${product.brand}` : ''}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
              {product.name}
            </h1>
              <BrandPanel product={product} />
            <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {summary.status === 'unknown' ? 'A conferir' : formatQty(summary.estimatedAvailableStock, product.unit) + ' disponíveis'}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Ideal: {formatQty(product.idealStock, product.unit)} · Mín.: {formatQty(product.minStock, product.unit)}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {summary.status === 'unknown' ? 'Sem contagem' : summary.isEstimated ? 'Estimado' : 'Contado'}
              </span>
            </div>

            <div className="mt-3 max-w-md">
              <StockProgressBar percent={summary.percentOfIdeal} status={summary.status} />
            </div>

            {summary.expiredStock > 0 && (
              <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">
                {formatQty(summary.expiredStock, product.unit)} vencidos ficam fora da contagem disponível.
              </p>
            )}
            {recommendation && summary.status !== 'unknown' && (
              <p className="mt-3 text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl px-3.5 py-2.5">
                {recommendation}
              </p>
            )}
          </div>
        </div>

        <LinkStock key={product.id} product={product} onToast={onToast} />
        {/* Special control methods */}
        {product.controlMethod === 'percentage' && (
          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <PackageCounter
              key={product.id + '-' + summary.availableStock}
              product={product} available={summary.availableStock}
              onConfirm={(qty) => handleCount(qty, 'Contagem de embalagens')}
            />
          </div>
        )}

        {product.controlMethod === 'binary' && (
          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleBinarySet(true)}
              className={`min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
                summary.availableStock > 0
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Check className="w-4 h-4" /> Tenho em casa
            </button>
            <button
              type="button"
              onClick={() => handleBinarySet(false)}
              className={`min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
                summary.status === 'empty'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <XCircle className="w-4 h-4" /> Acabou
            </button>
          </div>
        )}

        {/* Quick Actions Grid */}
        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => {
              setQtyInput(String(product.packageSize || 1).replace('.', ','));
              setActionModal('add');
            }}
            className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-700 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Adicionar estoque
          </button>
          <button
            type="button"
            onClick={() => {
              setQtyInput('1');
              setActionModal('consume');
            }}
            className="min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <Minus className="w-4 h-4" /> Registrar consumo
          </button>
          <button
            type="button"
            onClick={handleAddToList}
            className="min-h-[44px] rounded-xl border border-emerald-600/40 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
          >
            <ShoppingCart className="w-4 h-4" /> Na lista
          </button>
          <button
            type="button"
            onClick={() => onCompare(product)}
            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Scale className="w-4 h-4" /> Comparar preços
          </button>
          <button
            type="button"
            onClick={() => {
              setQtyInput(String(summary.estimatedAvailableStock).replace('.', ','));
              setActionModal('correct');
            }}
            className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" /> Corrigir qtd.
          </button>
          <button
            type="button"
            onClick={() => setActionModal('batch')}
            className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <CalendarClock className="w-3.5 h-3.5" /> Novo lote / validade
          </button>
          <button
            type="button"
            onClick={() => setActionModal('transfer')}
            className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" /> Transferir local
          </button>
          <button
            type="button"
            onClick={() => {
              setQtyInput('1');
              setActionModal('discard');
            }}
            className="min-h-[42px] rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Perda / descarte
          </button>
        </div>

        {/* Forecast feedback */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={handleMarkEmpty}
            className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Acabou antes do previsto
          </button>
          {summary.isEstimated && (
            <button
              type="button"
              onClick={() => handleCount(summary.estimatedAvailableStock, 'Estimativa confirmada')}
              className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium cursor-pointer"
            >
              Confirmar estimativa
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setQtyInput(String(product.packageSize || 1).replace('.', ','));
              setActionModal('price');
            }}
            className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Registrar preço encontrado
          </button>
          <button
            type="button"
            onClick={async () => {
              await db.products.update(product.id, { monitoringEnabled: !product.monitoringEnabled });
              onToast(
                product.monitoringEnabled
                  ? 'Monitoramento automático desativado.'
                  : 'Monitoramento automático reativado.',
                'info',
              );
            }}
            className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {product.monitoringEnabled ? 'Não monitorar este produto' : 'Reativar monitoramento'}
          </button>
        </div>
      </div>

      {/* Metrics grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Duração estimada</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary.daysRemaining !== null ? `${Math.round(summary.daysRemaining)} dias` : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Confiança: {CONFIDENCE_LABELS[summary.forecastConfidence]}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Consumo médio</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary.dailyConsumption ? `${formatNumberBR(summary.dailyConsumption, 2)} ${product.unit}/dia` : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.monthlyConsumption ? `~${formatQty(summary.monthlyConsumption, product.unit)}/mês` : 'Aguardando histórico'}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Valor em estoque</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatBRL(summary.estimatedValue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Último: {analytics.lastPaid ? formatUnitPriceBRL(analytics.lastPaid, analytics.normalizedUnit) : '—'}
          </p>
          {(() => {
            if (!analytics.lastPaid || !['kg', 'L', 'un', 'm'].includes(analytics.normalizedUnit)) return null;
            const unitRef = analytics.normalizedUnit as 'kg' | 'L' | 'un' | 'm';
            let lastPaidInStockUnit = 0;
            try {
              lastPaidInStockUnit = analytics.lastPaid / convertQuantity(1, unitRef, product.unit);
            } catch {
              return null;
            }
            const currentUnitCost = getProductUnitCost(product);
            const diverges =
              lastPaidInStockUnit > 0 &&
              currentUnitCost > 0 &&
              Math.abs(currentUnitCost - lastPaidInStockUnit) / Math.max(currentUnitCost, lastPaidInStockUnit) > 0.02;
            if (!diverges) return null;
            return (
              <button
                type="button"
                onClick={async () => {
                  await db.products.update(product.id, {
                    lastPaidPrice: lastPaidInStockUnit,
                    averageCost: lastPaidInStockUnit,
                    lastUpdatedAt: new Date().toISOString(),
                  });
                  onToast('Valor em estoque atualizado pelo último preço pago.');
                }}
                className="mt-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 underline underline-offset-2 cursor-pointer"
              >
                Atualizar estoque pelo último preço
              </button>
            );
          })()}
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Referência de preço</p>
          <div className="mt-1">
            <PriceTierText tier={analytics.lastPaid ? analytics.classify(analytics.lastPaid) : 'none'} />
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {analytics.cheapLimit && analytics.expensiveLimit
              ? `Barato até ${formatUnitPriceBRL(analytics.cheapLimit, analytics.normalizedUnit)}`
              : 'Sem histórico'}
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Evolução do estoque ({product.unit})
          </h3>
          {stockChartData.length >= 2 ? (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={stockChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" width={40} />
                  <Tooltip />
                  <Line type="monotone" dataKey="estoque" stroke="#059669" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Registre pelo menos 2 movimentações para visualizar a curva de estoque.
            </p>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Evolução dos preços (R$/{analytics.normalizedUnit})
          </h3>
          {priceChartData.length >= 2 ? (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={priceChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" width={48} />
                  <Tooltip formatter={(val) => [formatUnitPriceBRL(Number(val), analytics.normalizedUnit), 'Preço']} />
                  <Line type="monotone" dataKey="preco" stroke="#0284c7" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Cadastre ao menos 2 preços reais ou observados para acompanhar a tendência.
            </p>
          )}
        </div>
      </div>

      {/* Lots & Movements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Lotes e validades
          </h3>
          {productBatches.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              {product.expiryDate
                ? `Validade principal: ${formatDateBR(product.expiryDate)}`
                : 'Nenhum lote individual cadastrado.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {productBatches.map((b) => (
                <li key={b.id} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatQty(b.quantity, product.unit)}
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    Vence em {formatDateBR(b.expiryDate)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 border border-slate-200/80 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Histórico de movimentações
          </h3>
          {productMovs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">Nenhuma movimentação registrada.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {productMovs.map((m) => (
                <li key={m.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className={`font-medium ${m.reversedById ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'}`}>
                      {MOV_LABELS[m.type]} · {m.source}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {formatDateTimeBR(m.timestamp)} · {formatQty(m.previousStock, m.unit)} → {formatQty(m.newStock, m.unit)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        m.quantityDelta > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : m.quantityDelta < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {m.quantityDelta > 0 ? '+' : ''}
                      {formatNumberBR(m.quantityDelta, 2)}
                    </span>
                    {!m.reversedById && !m.stockLink && m.type !== 'reversal' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await reverseStockMovement(m.id);
                          onToast(ok ? 'Movimentação estornada.' : 'Não foi possível estornar.', ok ? 'info' : 'error');
                        }}
                        title="Desfazer movimentação"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Action modal */}
      <ModalShell
        open={actionModal !== null}
        title={
          actionModal === 'add'
            ? 'Adicionar estoque'
            : actionModal === 'consume'
              ? 'Registrar consumo'
              : actionModal === 'correct'
                ? 'Corrigir quantidade'
                : actionModal === 'discard'
                  ? 'Registrar perda ou descarte'
                  : actionModal === 'batch'
                    ? 'Adicionar lote com validade'
                    : actionModal === 'transfer'
                      ? 'Transferir de local'
                      : 'Registrar preço encontrado'
        }
        onClose={() => setActionModal(null)}
        footer={
          <button
            type="submit"
            form="detail-action-form"
            className="w-full min-h-[46px] rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
          >
            Confirmar
          </button>
        }
      >
        <form id="detail-action-form" onSubmit={handleModalSubmit} className="space-y-4">
          {actionModal === 'transfer' ? (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Novo local de armazenamento
              </label>
              <select
                value={targetLocId}
                onChange={(e) => setTargetLocId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                {actionModal === 'correct'
                  ? `Quantidade disponível, sem vencidos (${product.unit})`
                  : actionModal === 'price'
                    ? `Peso/volume da embalagem (${product.unit})`
                    : `Quantidade (${product.unit})`}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={qtyInput}
                onChange={(e) => setQtyInput(e.target.value)}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono tabular-nums"
              />
            </div>
          )}

          {(actionModal === 'add' || actionModal === 'price') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                {actionModal === 'price' ? 'Preço total da embalagem (R$)' : `Preço por ${product.unit} (opcional)`}
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                required={actionModal === 'price'}
                placeholder="0,00"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono tabular-nums"
              />
            </div>
          )}

          {actionModal === 'price' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Supermercado
                </label>
                <select
                  value={selectedMarketId}
                  onChange={(e) => setSelectedMarketId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="">Outro / não informado</option>
                  {supermarkets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={obsOnly}
                  onChange={(e) => setObsOnly(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                Apenas observado na prateleira (não comprado)
              </label>
            </>
          )}

          {(actionModal === 'add' || actionModal === 'batch') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Data de validade {actionModal === 'batch' ? '*' : '(opcional)'}
              </label>
              <input
                type="date"
                value={dateInput}
                required={actionModal === 'batch'}
                onChange={(e) => setDateInput(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
              />
            </div>
          )}
        </form>
      </ModalShell>
    </div>
  );
}
