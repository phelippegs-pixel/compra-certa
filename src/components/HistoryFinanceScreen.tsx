import { BarChart3, Receipt, Store, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  compareListAcrossSupermarkets,
  computePriceAnalytics,
  computeProductSummary,
} from '../lib/calculations.ts';
import {
  currentMonthKey,
  formatBRL,
  formatDateBR,
  formatPercentBR,
  formatUnitPriceBRL,
  monthLabelBR,
} from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  MonthlyBudget,
  PriceRecord,
  Product,
  Purchase,
  PurchaseItem,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  Supermarket,
} from '../types/domain.ts';
import { EmptyState, PriceTierText } from './UIComponents.tsx';

type HistoryTab = 'finance' | 'prices' | 'markets' | 'purchases';

const PIE_COLORS = ['#059669', '#0284c7', '#f59e0b', '#e11d48', '#6366f1', '#14b8a6', '#8b5cf6', '#64748b'];

export function HistoryFinanceScreen({
  products,
  categories,
  supermarkets,
  batches,
  movements,
  purchases,
  purchaseItems,
  priceRecords,
  activeListItems,
  monthlyBudgets,
  settings,
  initialProductId,
  onOpenReceipt,
}: {
  products: Product[];
  categories: Category[];
  supermarkets: Supermarket[];
  batches: StockBatch[];
  movements: StockMovement[];
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
  priceRecords: PriceRecord[];
  activeListItems: ShoppingListItem[];
  monthlyBudgets: MonthlyBudget[];
  settings: AppSettings;
  initialProductId?: string | null;
  onOpenReceipt: () => void;
}) {
  const [tab, setTab] = useState<HistoryTab>(initialProductId ? 'prices' : 'finance');
  const [selectedProdId, setSelectedProdId] = useState<string>(initialProductId ?? products[0]?.id ?? '');
  const [windowDays, setWindowDays] = useState<number | 'all'>(90);
  const [marketFilter, setMarketFilter] = useState('all');

  const monthKey = currentMonthKey();

  // Finance analytics
  const finance = useMemo(() => {
    const budget = monthlyBudgets.find((b) => b.monthKey === monthKey)?.amount ?? settings.defaultBudget;
    const monthPurchases = purchases.filter((p) => p.purchaseDate.startsWith(monthKey));
    const spentMonth = monthPurchases.reduce((s, p) => s + p.totalAmount, 0);

    // By category (this month)
    const monthPurIds = new Set(monthPurchases.map((p) => p.id));
    const catTotals = new Map<string, number>();
    const prodImpact = new Map<string, { name: string; total: number }>();

    for (const pi of purchaseItems) {
      if (!monthPurIds.has(pi.purchaseId)) continue;
      catTotals.set(pi.categoryId, (catTotals.get(pi.categoryId) ?? 0) + pi.totalPrice);
      const curr = prodImpact.get(pi.productName) ?? { name: pi.productName, total: 0 };
      curr.total += pi.totalPrice;
      prodImpact.set(pi.productName, curr);
    }

    const categoryData = [...catTotals.entries()]
      .map(([cid, value]) => ({
        name: categories.find((c) => c.id === cid)?.name ?? 'Outros',
        value: Number(value.toFixed(2)),
      }))
      .sort((a, b) => b.value - a.value);

    // By supermarket
    const storeTotals = new Map<string, number>();
    for (const p of monthPurchases) {
      storeTotals.set(p.supermarketName, (storeTotals.get(p.supermarketName) ?? 0) + p.totalAmount);
    }
    const storeData = [...storeTotals.entries()]
      .map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
      .sort((a, b) => b.value - a.value);

    // Monthly evolution
    const monthTotals = new Map<string, number>();
    for (const p of purchases) {
      const mk = p.purchaseDate.slice(0, 7);
      monthTotals.set(mk, (monthTotals.get(mk) ?? 0) + p.totalAmount);
    }
    const monthlySeries = [...monthTotals.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-6)
      .map(([mk, total]) => ({ month: monthLabelBR(mk), total: Number(total.toFixed(2)) }));

    // Stock acquisition value vs replacement cost
    let acquisitionValue = 0;
    let replacementCost = 0;
    for (const p of products) {
      const sum = computeProductSummary(p, batches, movements, settings);
      acquisitionValue += sum.availableStock * (p.averageCost || p.lastPaidPrice || 0);
      replacementCost += sum.restockEstimatedCost;
    }

    // Discard losses
    const discardLoss = movements
      .filter((m) => m.type === 'discard')
      .reduce((s, m) => s + (m.totalValue ?? 0), 0);

    return {
      budget,
      spentMonth,
      available: budget - spentMonth,
      categoryData,
      storeData,
      monthlySeries,
      topProducts: [...prodImpact.values()].sort((a, b) => b.total - a.total).slice(0, 5),
      acquisitionValue,
      replacementCost,
      discardLoss,
    };
  }, [purchases, purchaseItems, products, categories, batches, movements, monthlyBudgets, settings, monthKey]);

  // Price history analytics for selected product
  const activeProduct = products.find((p) => p.id === selectedProdId) ?? products[0];
  const priceAnalytics = useMemo(() => {
    if (!activeProduct) return null;
    return computePriceAnalytics(activeProduct, priceRecords, settings, windowDays, marketFilter);
  }, [activeProduct, priceRecords, settings, windowDays, marketFilter]);

  const priceSeries = useMemo(() => {
    if (!activeProduct) return [];
    return priceRecords
      .filter((r) => r.productId === activeProduct.id && (marketFilter === 'all' || r.supermarketId === marketFilter))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => ({
        date: formatDateBR(r.date).slice(0, 5),
        preco: Number(r.normalizedPrice.toFixed(4)),
        mercado: r.supermarketName,
        tipo: r.sourceType === 'observed' ? 'Observado' : 'Pago',
      }));
  }, [activeProduct, priceRecords, marketFilter]);

  // Supermarket comparison
  const marketComparison = useMemo(
    () => compareListAcrossSupermarkets(activeListItems.filter((i) => !i.checked), products, supermarkets, priceRecords),
    [activeListItems, products, supermarkets, priceRecords],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Histórico e financeiro
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Acompanhe gastos, preços pagos e qual supermercado compensa mais.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenReceipt}
          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
        >
          <Receipt className="w-4 h-4" /> Registrar cupom
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        {[
          { id: 'finance' as const, label: 'Finanças' },
          { id: 'prices' as const, label: 'Preços' },
          { id: 'markets' as const, label: 'Mercados' },
          { id: 'purchases' as const, label: 'Compras' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* FINANCE TAB */}
      {tab === 'finance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500">Gasto no mês</p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(finance.spentMonth)}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">Saldo: {formatBRL(finance.available)}</p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500">Valor do estoque</p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(finance.acquisitionValue)}
              </p>
              <p className="text-xs text-slate-500">Custo médio pago</p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500">Custo de reposição</p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(finance.replacementCost)}
              </p>
              <p className="text-xs text-slate-500">Para o estoque ideal</p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500">Perdas / descartes</p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                {formatBRL(finance.discardLoss)}
              </p>
              <p className="text-xs text-slate-500">Acumulado</p>
            </div>
          </div>

          {purchases.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="Sem compras registradas ainda"
              description="Finalize uma compra no Modo mercado ou importe um cupom fiscal para acompanhar seus gráficos financeiros."
              actionLabel="Registrar cupom fiscal"
              onAction={onOpenReceipt}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                  Evolução mensal dos gastos
                </h2>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={finance.monthlySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#64748b" />
                      <YAxis tick={{ fontSize: 11 }} stroke="#64748b" width={54} />
                      <Tooltip formatter={(val) => [formatBRL(Number(val)), 'Gasto']} />
                      <Bar dataKey="total" fill="#059669" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                  Gastos por categoria (mês atual)
                </h2>
                {finance.categoryData.length === 0 ? (
                  <p className="py-16 text-center text-xs text-slate-500">Sem itens categorizados neste mês.</p>
                ) : (
                  <div className="h-56 flex items-center gap-3">
                    <div className="flex-1 h-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={finance.categoryData} dataKey="value" nameKey="name" innerRadius={42} outerRadius={72} paddingAngle={2}>
                            {finance.categoryData.map((_, i) => (
                              <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(val) => [formatBRL(Number(val)), 'Total']} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <ul className="space-y-1.5 text-xs shrink-0 max-w-[140px]">
                      {finance.categoryData.slice(0, 6).map((c, i) => (
                        <li key={c.name} className="flex items-center gap-2 truncate">
                          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                          <span className="truncate text-slate-700 dark:text-slate-300">{c.name}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {finance.topProducts.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                Produtos que mais pesaram no orçamento
              </h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {finance.topProducts.map((tp) => (
                  <li key={tp.name} className="py-2 flex items-center justify-between text-sm">
                    <span className="text-slate-800 dark:text-slate-200 truncate">{tp.name}</span>
                    <span className="font-mono font-semibold tabular-nums">{formatBRL(tp.total)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* PRICES TAB */}
      {tab === 'prices' && (
        <div className="space-y-4">
          {products.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title="Sem produtos para analisar"
              description="Cadastre produtos e registre compras ou preços observados para acompanhar a mediana histórica."
            />
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={activeProduct?.id ?? ''}
                  onChange={(e) => setSelectedProdId(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  value={String(windowDays)}
                  onChange={(e) => setWindowDays(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                  className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="30">Últimos 30 dias</option>
                  <option value="90">Últimos 90 dias</option>
                  <option value="180">Últimos 180 dias</option>
                  <option value="365">Último ano</option>
                  <option value="all">Todo histórico</option>
                </select>
                <select
                  value={marketFilter}
                  onChange={(e) => setMarketFilter(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="all">Todos os mercados</option>
                  {supermarkets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              {priceAnalytics && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                      <p className="text-xs text-slate-500">Último preço</p>
                      <p className="mt-1 text-lg font-bold font-mono tabular-nums">
                        {priceAnalytics.lastPaid ? formatUnitPriceBRL(priceAnalytics.lastPaid, priceAnalytics.normalizedUnit) : '—'}
                      </p>
                      <PriceTierText tier={priceAnalytics.lastPaid ? priceAnalytics.classify(priceAnalytics.lastPaid) : 'none'} />
                    </div>
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                      <p className="text-xs text-slate-500">Mediana (90 dias)</p>
                      <p className="mt-1 text-lg font-bold font-mono tabular-nums">
                        {priceAnalytics.median90 ? formatUnitPriceBRL(priceAnalytics.median90, priceAnalytics.normalizedUnit) : '—'}
                      </p>
                      <p className="text-xs text-slate-500">
                        Confiança: {priceAnalytics.confidence === 'high' ? 'Alta' : priceAnalytics.confidence === 'medium' ? 'Média' : priceAnalytics.confidence === 'low' ? 'Baixa' : 'Sem dados'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                      <p className="text-xs text-slate-500">Menor / Maior</p>
                      <p className="mt-1 text-sm font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {priceAnalytics.minPrice ? formatUnitPriceBRL(priceAnalytics.minPrice, priceAnalytics.normalizedUnit) : '—'}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-slate-500">
                        Máx: {priceAnalytics.maxPrice ? formatUnitPriceBRL(priceAnalytics.maxPrice, priceAnalytics.normalizedUnit) : '—'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                      <p className="text-xs text-slate-500">Mais barato em</p>
                      <p className="mt-1 text-sm font-semibold truncate text-slate-900 dark:text-slate-100">
                        {priceAnalytics.cheapestStore ?? '—'}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {priceAnalytics.cheapLimit ? `Barato até ${formatUnitPriceBRL(priceAnalytics.cheapLimit, priceAnalytics.normalizedUnit)}` : 'Sem referência'}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                      Histórico normalizado (R$/{priceAnalytics.normalizedUnit})
                    </h3>
                    {priceSeries.length < 2 ? (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Registre ao menos 2 preços deste produto para ver o gráfico de variação.
                      </p>
                    ) : (
                      <div className="h-56">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={priceSeries}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                            <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                            <YAxis tick={{ fontSize: 11 }} stroke="#64748b" width={54} />
                            <Tooltip formatter={(val) => [formatUnitPriceBRL(Number(val), priceAnalytics.normalizedUnit), 'Preço']} />
                            <Line type="monotone" dataKey="preco" stroke="#059669" strokeWidth={2.5} dot={{ r: 4 }} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* MARKETS TAB */}
      {tab === 'markets' && (
        <div className="space-y-4">
          {marketComparison.comparisons.length === 0 ? (
            <EmptyState
              icon={Store}
              title="Sem base suficiente para comparar mercados"
              description="Adicione produtos vinculados à sua lista e registre preços em diferentes supermercados para estimar onde a cesta sai mais em conta."
            />
          ) : (
            <>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {marketComparison.comparisons.map((mc, idx) => (
                  <div key={mc.supermarket.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {idx === 0 && mc.knownCount > 0 ? 'Menor estimado · ' : ''}
                        {mc.supermarket.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Cobertura: {formatPercentBR(mc.coveragePct, 0)} ({mc.knownCount} conhecidos, {mc.unknownCount} sem preço)
                        {mc.lastUpdatedDate ? ` · Atualizado em ${formatDateBR(mc.lastUpdatedDate)}` : ''}
                      </p>
                    </div>
                    <div className="sm:text-right">
                      <p className="font-mono font-bold tabular-nums text-base text-slate-900 dark:text-slate-100">
                        {mc.knownCount > 0 ? formatBRL(mc.estimatedTotal) : 'Sem referência'}
                      </p>
                      {marketComparison.commonProductIds.length > 0 && mc.knownCount > 0 && (
                        <p className="text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                          Cesta comum ({marketComparison.commonProductIds.length} itens): {formatBRL(mc.commonBasketTotal)}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 px-1">
                Produtos sem preço registrado não são somados como zero. Preços históricos servem apenas como referência e não representam ofertas atuais.
              </p>
            </>
          )}
        </div>
      )}

      {/* PURCHASES TAB */}
      {tab === 'purchases' && (
        <div className="space-y-3">
          {purchases.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="Nenhuma compra finalizada"
              description="As compras concluídas no Modo mercado ou importadas via cupom fiscal aparecerão aqui."
              actionLabel="Importar cupom fiscal"
              onAction={onOpenReceipt}
            />
          ) : (
            [...purchases]
              .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate))
              .map((p) => {
                const pItems = purchaseItems.filter((pi) => pi.purchaseId === p.id);
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {p.supermarketName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {formatDateBR(p.purchaseDate)} · {p.itemCount} item(ns) ·{' '}
                          {p.source === 'receipt' ? 'Cupom fiscal' : p.source === 'shopping_mode' ? 'Modo mercado' : 'Manual'}
                        </p>
                      </div>
                      <p className="font-mono font-bold tabular-nums text-base text-slate-900 dark:text-slate-100">
                        {formatBRL(p.totalAmount)}
                      </p>
                    </div>
                    {pItems.length > 0 && (
                      <ul className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {pItems.slice(0, 5).map((pi) => (
                          <li key={pi.id} className="flex justify-between gap-2">
                            <span className="truncate">{pi.productName} ({pi.quantity} {pi.unit})</span>
                            <span className="font-mono tabular-nums shrink-0">{formatBRL(pi.totalPrice)}</span>
                          </li>
                        ))}
                        {pItems.length > 5 && (
                          <li className="text-slate-400">+{pItems.length - 5} outro(s) item(ns)</li>
                        )}
                      </ul>
                    )}
                  </div>
                );
              })
          )}
        </div>
      )}
    </div>
  );
}
