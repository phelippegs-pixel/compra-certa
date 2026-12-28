import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ClipboardCheck,
  Package,
  Receipt,
  Scale,
  ShoppingCart,
  Sparkles,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import { useMemo } from 'react';
import { computePriceAnalytics, computeProductSummary, quickAuditProducts } from '../lib/calculations.ts';
import { currentMonthKey, formatBRL, formatDateBR, formatPercentBR, formatQty } from '../lib/format.ts';
import type {
  AppSettings,
  Category,
  MonthlyBudget,
  PriceRecord,
  Product,
  Purchase,
  ShoppingListItem,
  StockBatch,
  StockMovement,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { EmptyState, StockProgressBar } from './UIComponents.tsx';

export function HomeScreen({
  shopping, onFilter, onQuickAudit,
  settings,
  products,
  categories,
  batches,
  movements,
  purchases,
  priceRecords,
  activeListItems,
  monthlyBudgets,
  onNavigateTab,
  onOpenQuickAction,
  onSelectProduct,
  onLoadDemo,
}: {
  shopping: boolean;
  onFilter: (filter: 'low' | 'empty' | 'expiring') => void;
  onQuickAudit: () => void;
  settings: AppSettings;
  products: Product[];
  categories: Category[];
  batches: StockBatch[];
  movements: StockMovement[];
  purchases: Purchase[];
  priceRecords: PriceRecord[];
  activeListItems: ShoppingListItem[];
  monthlyBudgets: MonthlyBudget[];
  onNavigateTab: (tab: 'list' | 'compare' | 'pantry' | 'history') => void;
  onOpenQuickAction: (action: 'smart_list' | 'shopping_mode' | 'compare' | 'receipt' | 'audit' | 'new_product') => void;
  onSelectProduct: (product: Product) => void;
  onLoadDemo: () => void;
}) {
  const monthKey = currentMonthKey();

  const metrics = useMemo(() => {
    const budgetObj = monthlyBudgets.find((b) => b.monthKey === monthKey);
    const monthlyBudget = budgetObj?.amount ?? settings.defaultBudget;

    const monthPurchases = purchases.filter((p) => p.purchaseDate.startsWith(monthKey));
    const spentThisMonth = monthPurchases.reduce((s, p) => s + p.totalAmount, 0);
    const budgetRemaining = monthlyBudget - spentThisMonth;
    const budgetPct = monthlyBudget > 0 ? (spentThisMonth / monthlyBudget) * 100 : 0;

    // Summaries
    const summaries = products.map((p) => ({
      product: p,
      summary: computeProductSummary(p, batches, movements, settings),
      analytics: computePriceAnalytics(p, priceRecords, settings),
    }));

    const stockValue = summaries.reduce((s, x) => s + x.summary.estimatedValue, 0);
    const lowStockItems = summaries.filter((x) => x.summary.status === 'low' || x.summary.status === 'critical');
    const emptyItems = summaries.filter((x) => x.summary.status === 'empty');
    const expiringSoon = summaries
      .filter((x) => x.summary.daysToExpiry !== null && x.summary.daysToExpiry >= 0 && x.summary.daysToExpiry <= 15 && x.summary.totalStock > 0)
      .sort((a, b) => (a.summary.daysToExpiry ?? 999) - (b.summary.daysToExpiry ?? 999));

    const attentionItems = summaries
      .filter((x) => x.summary.status === 'empty' || x.summary.status === 'critical' || x.summary.status === 'low')
      .sort((a, b) => a.summary.percentOfIdeal - b.summary.percentOfIdeal)
      .slice(0, 8);

    const listPending = activeListItems.filter((i) => !i.checked && !i.deferred && !i.unavailable);
    const nextPurchaseEstimate = listPending.reduce((s, i) => {
      const unitPrice = i.unitPrice && i.isPriceConfirmed ? i.unitPrice : i.estimatedUnitPrice ?? 0;
      return s + unitPrice * i.quantity;
    }, 0);

    // Estimated historical savings (compare paid price against median90)
    let estimatedSavings = 0;
    for (const r of priceRecords) {
      if ((r.sourceType === 'paid' || r.sourceType === 'receipt') && r.date.startsWith(monthKey)) {
        const entry = summaries.find((x) => x.product.id === r.productId);
        if (entry?.analytics.median90 && entry.analytics.median90 > r.normalizedPrice) {
          const factor =
            r.normalizedUnit === 'kg' || r.normalizedUnit === 'L'
              ? 1000
              : r.normalizedUnit === '100 g' || r.normalizedUnit === '100 ml'
                ? 100
                : 1;
          const totalBase =
            r.unit === 'kg' || r.unit === 'L'
              ? r.packageSize * r.unitsPerPackage * 1000
              : r.unit === 'dz'
                ? r.packageSize * r.unitsPerPackage * 12
                : r.packageSize * r.unitsPerPackage;
          estimatedSavings += ((entry.analytics.median90 - r.normalizedPrice) / factor) * totalBase;
        }
      }
    }

    // Real-data smart suggestions
    const suggestions: Array<{ text: string; tone: 'emerald' | 'amber' | 'rose' | 'sky'; product?: Product }> = [];
    for (const x of summaries) {
      if (x.summary.daysRemaining !== null && x.summary.daysRemaining <= 5 && x.summary.estimatedAvailableStock > 0) {
        suggestions.push({
          text: `${x.product.name} provavelmente acabará em ${Math.max(1, Math.round(x.summary.daysRemaining))} dia(s).`,
          tone: 'amber',
          product: x.product,
        });
      }
    }
    if (lowStockItems.length + emptyItems.length > 0) {
      suggestions.push({
        text: `Existem ${lowStockItems.length + emptyItems.length} produto(s) abaixo do mínimo ou esgotados na despensa.`,
        tone: 'rose',
      });
    }
    const expiring7 = expiringSoon.filter((x) => x.summary.daysToExpiry !== null && x.summary.daysToExpiry <= 7);
    if (expiring7.length > 0) {
      suggestions.push({
        text: `${expiring7.length} produto(s) vencerão nos próximos 7 dias ou já venceram.`,
        tone: 'rose',
      });
    }
    for (const x of summaries) {
      if (x.summary.daysRemaining !== null && x.summary.daysRemaining >= 18) {
        suggestions.push({
          text: `Você ainda possui ${x.product.name.toLowerCase()} suficiente para aproximadamente ${Math.round(x.summary.daysRemaining)} dias.`,
          tone: 'emerald',
          product: x.product,
        });
        break;
      }
    }

    return {
      monthlyBudget,
      spentThisMonth,
      budgetRemaining,
      budgetPct,
      estimatedSavings,
      stockValue,
      lowCount: lowStockItems.length,
      emptyCount: emptyItems.length,
      expiringSoon,
      attentionItems,
      listCount: listPending.length,
      missingPrices: listPending.filter(i => !(i.isPriceConfirmed ? i.unitPrice : i.estimatedUnitPrice)).length,
      unsettled: monthPurchases.filter(p => p.totalPending).length,
      audit: quickAuditProducts(products, batches, movements, settings, activeListItems),
      firstUse: summaries.every(p => p.summary.status === 'unknown') && !activeListItems.length,
      nextPurchaseEstimate,
      suggestions: suggestions.slice(0, 5),
    };
  }, [products, batches, movements, purchases, priceRecords, activeListItems, monthlyBudgets, settings, monthKey]);

  const greetingHour = new Date().getHours();
  const greetingPrefix =
    greetingHour < 12 ? 'Bom dia' : greetingHour < 18 ? 'Boa tarde' : 'Boa noite';

  return (
    <div className="space-y-6">
      {/* Header greeting */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {greetingPrefix}, {settings.greetingName || 'Família'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Resumo da casa
          </h1>
        </div>
        {settings.demoModeActive && (
          <span className="text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-3 py-1.5 rounded-lg">
            Modo demonstração ativo
          </span>
        )}
      </div>

      <section className="rounded-2xl bg-emerald-700 text-white p-4 sm:p-5 flex flex-wrap items-center gap-3 justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">{shopping ? 'Compra em andamento' : metrics.firstUse ? 'O que vocês costumam comprar?' :
            metrics.audit.length ? 'Confira antes de sair' : metrics.listCount ? 'Lista da casa pronta' : 'Planeje a próxima compra'}</h2>
          <p className="text-sm text-emerald-50 mt-1">
            {shopping ? `${activeListItems.filter(i => i.checked).length} no carrinho · ${metrics.listCount} pendentes`
             : metrics.firstUse ? 'Escolha os básicos da casa e confira o que já tem.'
             : metrics.audit.length ? metrics.audit.map(p => p.name).join(' · ')
             : 'Use o estoque e os preços da casa para decidir o que levar.'}
          </p>
        </div>
        <button type="button" className="inline-flex items-center gap-2 rounded-xl min-h-11 bg-white px-4 text-sm font-bold text-emerald-900"
          onClick={() => {
            if (shopping) onOpenQuickAction('shopping_mode');
            else if (!metrics.firstUse && metrics.audit.length) onQuickAudit();
            else onOpenQuickAction(metrics.listCount ? 'shopping_mode' : 'smart_list');
          }}>
          {shopping ? 'Continuar compra' : !metrics.firstUse && metrics.audit.length ?
            'Conferir ' + metrics.audit.length + (metrics.audit.length === 1 ? ' item' : ' itens') :
            metrics.listCount ? 'Iniciar compra' : 'Preparar lista'} <ArrowRight size={17} />
        </button>
      </section>
      {metrics.unsettled > 0 && <button className="text-left text-sm text-amber-800 dark:text-amber-300" type="button"
        onClick={() => onOpenQuickAction('receipt')}>
        {metrics.unsettled} compra(s) com total pendente. O orçamento inclui apenas os valores conhecidos. Conferir cupom →
      </button>}

      {/* Budget Hero Card + Key Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <div className="lg:col-span-2 rounded-2xl bg-slate-900 text-white p-4 sm:p-6 shadow-sm flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-emerald-100">Gasto no mês atual</p>
              <p className="mt-1 text-xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight">
                {formatBRL(metrics.spentThisMonth)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-emerald-100">Orçamento disponível</p>
              <p
                className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                  metrics.budgetRemaining < 0 ? 'text-amber-200' : 'text-white'
                }`}
              >
                {formatBRL(metrics.budgetRemaining)}
              </p>
            </div>
          </div>

          <div className="mt-5">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/20">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  metrics.budgetPct > 100
                    ? 'bg-rose-300'
                    : metrics.budgetPct > 85
                      ? 'bg-amber-300'
                      : 'bg-white'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, metrics.budgetPct))}%` }}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
              <span className="tabular-nums">
                {formatPercentBR(metrics.budgetPct, 0)} de {formatBRL(metrics.monthlyBudget)}
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-white tabular-nums">
                <TrendingDown className="w-3.5 h-3.5" />
                Economia estimada de {formatBRL(metrics.estimatedSavings)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Valor em estoque</span>
              <Package className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatBRL(metrics.stockValue)}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {products.length} produto(s) cadastrado(s)
            </p>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Próxima compra</span>
              <Wallet className="w-4 h-4 text-sky-600" />
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {metrics.listCount && metrics.missingPrices === metrics.listCount ? 'Sem preço' :
                metrics.listCount ? formatBRL(metrics.nextPurchaseEstimate) : 'Lista vazia'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {metrics.listCount} item(ns){metrics.missingPrices > 0 ? ' · ' + metrics.missingPrices + ' sem preço' : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Alert counters row */}
      <div className="grid grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onFilter('low')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 text-left hover:border-amber-400 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Acabando</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {metrics.lowCount}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onFilter('empty')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 text-left hover:border-rose-400 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Esgotados</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {metrics.emptyCount}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onFilter('expiring')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 text-left hover:border-sky-400 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Vencendo</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.expiringSoon.length}
          </p>
        </button>
      </div>

      {/* Quick actions */}
      <div>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Ações rápidas</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {[
            { id: 'smart_list' as const, label: 'Gerar lista inteligente', icon: Sparkles, accent: true },
            { id: 'shopping_mode' as const, label: 'Iniciar compras', icon: ShoppingCart },
            { id: 'compare' as const, label: 'Comparar preços', icon: Scale },
            { id: 'receipt' as const, label: 'Registrar cupom', icon: Receipt },
            { id: 'audit' as const, label: 'Conferir estoque', icon: ClipboardCheck },
          ].map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() => onOpenQuickAction(act.id)}
              className={`min-h-[54px] rounded-2xl p-3.5 flex items-center gap-2.5 text-left text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer ${
                act.accent
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-emerald-400'
              }`}
            >
              <act.icon className={`w-5 h-5 shrink-0 ${act.accent ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'}`} />
              <span className="leading-snug">{act.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Empty state if brand new */}
      {products.length === 0 ? (
        <EmptyState
          icon={Package}
          title="Sua despensa está pronta para começar"
          description="Cadastre seu primeiro produto em segundos ou carregue exemplos opcionais para testar gráficos, previsão de consumo e comparador."
          actionLabel="Cadastrar primeiro produto"
          onAction={() => onOpenQuickAction('new_product')}
          secondaryActionLabel="Explorar com dados de exemplo"
          onSecondaryAction={onLoadDemo}
        />
      ) : (
        <>
          {/* Atenção na despensa */}
          {metrics.attentionItems.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Atenção na despensa
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('pantry')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Ver tudo <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {metrics.attentionItems.map(({ product, summary }) => {
                  const cat = categories.find((c) => c.id === product.categoryId);
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => onSelectProduct(product)}
                      className="w-40 shrink-0 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 text-left hover:border-emerald-400 transition-colors cursor-pointer"
                    >
                      <ProductThumbnail
                        name={product.name}
                        imageDataUrl={product.imageDataUrl}
                        iconKey={cat?.iconKey}
                        size="full"
                        className="h-24 mb-2.5"
                      />
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {product.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {formatQty(summary.estimatedAvailableStock, product.unit)}
                        {summary.daysRemaining !== null
                          ? ` · ~${Math.round(summary.daysRemaining)} d`
                          : ''}
                      </p>
                      <div className="mt-2">
                        <StockProgressBar percent={summary.percentOfIdeal} status={summary.status} compact showLabel={false} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Consumir primeiro + Sugestões inteligentes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
              <div className="flex items-center gap-2 mb-3">
                <CalendarClock className="w-4 h-4 text-amber-600" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Consumir primeiro
                </h2>
              </div>
              {metrics.expiringSoon.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                  Nenhum produto vencendo nos próximos 15 dias.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {metrics.expiringSoon.slice(0, 5).map(({ product, summary }) => {
                    const expired = (summary.daysToExpiry ?? 0) < 0;
                    return (
                      <li key={product.id}>
                        <button
                          type="button"
                          onClick={() => onSelectProduct(product)}
                          className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {product.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Validade: {formatDateBR(summary.nearestExpiryDate)}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold shrink-0 tabular-nums ${
                              expired
                                ? 'text-rose-700 dark:text-rose-400'
                                : (summary.daysToExpiry ?? 99) <= 5
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {expired
                              ? 'Vencido'
                              : summary.daysToExpiry === 0
                                ? 'Vence hoje'
                                : `Em ${summary.daysToExpiry} dia(s)`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
              <div className="flex items-center gap-2 mb-3">
                <AlertTriangle className="w-4 h-4 text-emerald-600" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Sugestões inteligentes
                </h2>
              </div>
              {metrics.suggestions.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                  Tudo sob controle por enquanto. Conforme registrar compras e conferências, novas previsões aparecerão aqui.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {metrics.suggestions.map((s, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-200"
                    >
                      {s.text}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
