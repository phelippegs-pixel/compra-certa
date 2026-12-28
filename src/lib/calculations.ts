import type {
  AppSettings,
  Category,
  ForecastConfidence,
  ListStrategy,
  PriceRecord,
  Product,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  Supermarket,
  UnitCode,
} from '../types/domain.ts';
import { daysBetween, formatQty, normalizeText, parseNumberBR, todayISO } from './format.ts';
import { areUnitsCompatible, convertQuantity, defaultReferenceUnit, convertToBase, FAMILY_BASE_MULTIPLIER, getUnitFamily, type ReferenceUnit } from './units.ts';

export type StockHealthStatus = 'ok' | 'low' | 'critical' | 'empty' | 'unknown';

export interface ProductStockSummary {
  /** Total stock recorded (including expired lots if any) */
  totalStock: number;
  /** Available stock excluding expired batches */
  availableStock: number;
  /** Expired stock quantity excluded from consumption planning */
  expiredStock: number;
  /** Estimated stock adjusted by elapsed days for 'auto' control mode */
  estimatedAvailableStock: number;
  /** Percentage of ideal stock (can exceed 100%) */
  percentOfIdeal: number;
  /** Whether below configured minimum stock */
  belowMin: boolean;
  /** Semantic status */
  status: StockHealthStatus;
  /** Estimated days remaining (null if insufficient consumption data) */
  daysRemaining: number | null;
  /** Weighted moving average daily consumption */
  dailyConsumption: number | null;
  /** Monthly consumption (30 days) */
  monthlyConsumption: number | null;
  /** Confidence in consumption estimate */
  forecastConfidence: ForecastConfidence;
  /** Earliest valid expiry date among active batches */
  nearestExpiryDate?: string;
  /** Days until nearest expiry (negative if expired) */
  daysToExpiry: number | null;
  /** Estimated value of remaining stock using weighted avg cost */
  estimatedValue: number;
  /** Estimated cost to restock to ideal level */
  restockNeededQty: number;
  restockEstimatedCost: number;
  /** Whether product is considered estimated vs confirmed */
  isEstimated: boolean;
}

/**
 * Estimates daily consumption using weighted moving average of purchase/audit intervals.
 * Never invents consumption when insufficient history exists.
 */
export function estimateDailyConsumption(
  product: Product,
  movements: StockMovement[],
): { daily: number | null; confidence: ForecastConfidence; avgPurchaseIntervalDays: number | null } {
  if (!product.monitoringEnabled || product.controlMethod === 'binary') {
    return { daily: null, confidence: 'insufficient', avgPurchaseIntervalDays: null };
  }

  const productMovs = movements
    .filter((m) => m.productId === product.id && !m.reversedById && m.type !== 'reversal')
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  // Build observed consumption intervals between positive anchor events
  const purchases = productMovs.filter((m) => m.type === 'purchase' && m.quantityDelta > 0);
  const intervals: Array<{ rate: number; days: number }> = [];

  for (let i = 1; i < purchases.length; i++) {
    const prev = purchases[i - 1];
    const curr = purchases[i];
    const days = daysBetween(prev.timestamp, curr.timestamp);
    if (days >= 1) {
      // Consumed amount between prev purchase and curr purchase
      const losses = productMovs.reduce((sum, m) => m.type === 'discard' && m.timestamp > prev.timestamp &&
        m.timestamp <= curr.timestamp ? sum + Math.abs(m.quantityDelta) : sum, 0);
      const consumed = Math.max(0, prev.newStock - curr.previousStock - losses);
      if (consumed > 0) {
        intervals.push({ rate: consumed / days, days });
      }
    }
  }

  // Also check explicit consumption/correction events when few purchases exist
  const directConsumptions = productMovs.filter((m) => m.type === 'consumption' && m.quantityDelta < 0);
  if (intervals.length === 0 && directConsumptions.length >= 2) {
    const spanDays = Math.max(
      1,
      daysBetween(directConsumptions[0].timestamp, directConsumptions[directConsumptions.length - 1].timestamp),
    );
    const totalOut = directConsumptions.reduce((s, m) => s + Math.abs(m.quantityDelta), 0);
    if (totalOut > 0) {
      return {
        daily: totalOut / spanDays,
        confidence: directConsumptions.length >= 4 ? 'medium' : 'low',
        avgPurchaseIntervalDays: null,
      };
    }
  }

  if (intervals.length > 0) {
    // Weighted moving average: newer intervals receive linearly higher weight
    let weightedSum = 0;
    let totalWeight = 0;
    let daysSum = 0;
    intervals.forEach((it, idx) => {
      const w = idx + 1;
      weightedSum += it.rate * w;
      totalWeight += w;
      daysSum += it.days;
    });
    const daily = weightedSum / totalWeight;
    const confidence: ForecastConfidence =
      intervals.length >= 4 ? 'high' : intervals.length >= 2 ? 'medium' : 'low';
    return {
      daily: daily > 0 ? daily : null,
      confidence,
      avgPurchaseIntervalDays: daysSum / intervals.length,
    };
  }

  // Fall back to user-declared initial daily/monthly consumption if provided
  if (product.dailyConsumption && product.dailyConsumption > 0) {
    return { daily: product.dailyConsumption, confidence: 'low', avgPurchaseIntervalDays: null };
  }
  if (product.monthlyConsumption && product.monthlyConsumption > 0) {
    return { daily: product.monthlyConsumption / 30, confidence: 'low', avgPurchaseIntervalDays: null };
  }

  return { daily: null, confidence: 'insufficient', avgPurchaseIntervalDays: null };
}

export function computeProductSummary(
  product: Product,
  batches: StockBatch[],
  movements: StockMovement[],
  settings: AppSettings,
  asOf?: string,
): ProductStockSummary {
  const today = asOf?.slice(0, 10) ?? todayISO();
  const productBatches = batches.filter((b) => b.productId === product.id && b.quantity > 0);
  let expiredStock = 0;
  let nearestExpiryDate: string | undefined = product.expiryDate;

  if (productBatches.length > 0) {
    const validDates: string[] = [];
    for (const b of productBatches) {
      if (b.expiryDate) {
        const diff = Math.floor(daysBetween(today, b.expiryDate));
        if (diff < 0) {
          expiredStock += b.quantity;
        } else {
          validDates.push(b.expiryDate);
        }
      }
    }
    if (validDates.length > 0) {
      validDates.sort();
      nearestExpiryDate = validDates[0];
    } else if (productBatches.some((b) => b.expiryDate && Math.floor(daysBetween(today, b.expiryDate)) < 0)) {
      nearestExpiryDate = productBatches
        .map((b) => b.expiryDate)
        .filter((d): d is string => Boolean(d))
        .sort()[0];
    }
  } else if (product.expiryDate && Math.floor(daysBetween(today, product.expiryDate)) < 0) {
    expiredStock = product.currentStock;
  }

  const totalStock = Math.max(0, product.currentStock);
  expiredStock = Math.min(totalStock, expiredStock);
  const availableStock = Math.max(0, totalStock - expiredStock);

  const { daily, confidence: forecastConfidence } = estimateDailyConsumption(product, movements);

  // Automatic depletion calculation strictly from the last reliable anchor date (never double-counts)
  let estimatedAvailableStock = availableStock;
  let isEstimated = product.stockConfidence === 'estimated';

  if (product.controlMethod === 'auto' && daily && daily > 0 && product.monitoringEnabled) {
    const anchor = product.lastCheckedDate || product.lastUpdatedAt;
    if (anchor) {
      const elapsedDays = Math.max(0, daysBetween(anchor, asOf ?? new Date().toISOString()));
      if (elapsedDays >= 0.5) {
        estimatedAvailableStock = Math.max(0, Number((availableStock - daily * elapsedDays).toFixed(4)));
        isEstimated = true;
      }
    }
  }

  const percentOfIdeal =
    product.idealStock > 0
      ? (estimatedAvailableStock / product.idealStock) * 100
      : estimatedAvailableStock > 0
        ? 100
        : 0;

  const belowMin = product.minStock > 0 && estimatedAvailableStock < product.minStock;

  let status: StockHealthStatus = 'ok';
  if (product.stockConfidence === 'unknown' && totalStock === 0 && !product.lastCheckedDate) {
    status = 'unknown';
  } else if (estimatedAvailableStock <= 0.0001) {
    status = 'empty';
  } else if (product.controlMethod === 'binary') {
    status = estimatedAvailableStock > 0 ? 'ok' : 'empty';
  } else if (belowMin || percentOfIdeal < settings.stockYellowThreshold) {
    status = 'critical';
  } else if (percentOfIdeal <= settings.stockGreenThreshold) {
    status = 'low';
  } else {
    status = 'ok';
  }

  const daysRemaining =
    daily && daily > 0 ? Math.max(0, estimatedAvailableStock / daily) : null;

  const daysToExpiry = nearestExpiryDate
    ? Math.floor(daysBetween(today, nearestExpiryDate))
    : null;

  const unitCostRef = getProductUnitCost(product);
  const estimatedValue = estimatedAvailableStock * unitCostRef;

  const restockNeededQty = status === 'unknown' ? 0 : restockTarget(product, estimatedAvailableStock);
  const restockEstimatedCost = restockNeededQty * (product.lastPaidPrice || unitCostRef || 0);

  return {
    totalStock,
    availableStock,
    expiredStock,
    estimatedAvailableStock,
    percentOfIdeal,
    belowMin,
    status,
    daysRemaining,
    dailyConsumption: daily,
    monthlyConsumption: daily ? daily * 30 : null,
    forecastConfidence,
    nearestExpiryDate,
    daysToExpiry,
    estimatedValue,
    restockNeededQty,
    restockEstimatedCost,
    isEstimated,
  };
}

/** Price per stock unit (e.g., per L, per kg, per un). */
export function getProductUnitCost(product: Product): number {
  if (product.averageCost && product.averageCost > 0) return product.averageCost;
  if (product.lastPaidPrice && product.lastPaidPrice > 0) {
    return product.lastPaidPrice;
  }
  return 0;
}

export interface PriceAnalytics {
  paidCount90: number;
  count: number;
  lastPaid: number | null;
  lastPaidDate: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  avgPrice: number | null;
  median90: number | null;
  cheapestStore: string | null;
  cheapLimit: number | null;
  expensiveLimit: number | null;
  variationPct: number | null;
  normalizedUnit: string;
  confidence: ForecastConfidence;
  classify: (price: number) => 'cheap' | 'normal' | 'expensive' | 'none';
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function computePriceAnalytics(
  product: Product,
  records: PriceRecord[],
  settings: AppSettings,
  windowDays: number | 'all' = 'all',
  supermarketIdFilter?: string,
  brandFilter?: string,
): PriceAnalytics {
  const refUnit = defaultReferenceUnit(product.unit);
  const nowIso = todayISO();

  let filtered = records.filter((r) => r.productId === product.id);
  if (supermarketIdFilter && supermarketIdFilter !== 'all') {
    filtered = filtered.filter((r) => r.supermarketId === supermarketIdFilter);
  }
  if (brandFilter && brandFilter !== 'all') {
    filtered = filtered.filter((r) => (r.brand || '') === brandFilter);
  }
  if (windowDays !== 'all') {
    filtered = filtered.filter((r) => daysBetween(r.date, nowIso) <= windowDays);
  }

  filtered.sort((a, b) => b.date.localeCompare(a.date));

  // Uma cotação não deve alterar a referência pessoal de preços pagos.
  const last90 = records
    .filter((r) => r.productId === product.id && (r.sourceType === 'paid' || r.sourceType === 'receipt')
      && r.normalizedUnit === refUnit && daysBetween(r.date, nowIso) >= 0 && daysBetween(r.date, nowIso) <= 90)
    .map((r) => r.normalizedPrice)
    .filter((p) => p > 0);

  const med = last90.length >= 2 ? median(last90) : null;

  const cheapLimit = med !== null ? med * (1 - settings.priceCheapPct / 100) : null;
  const expensiveLimit = med !== null ? med * (1 + settings.priceExpensivePct / 100) : null;

  const prices = filtered.map((r) => r.normalizedPrice).filter((p) => p > 0);
  const minPrice = prices.length ? Math.min(...prices) : null;
  const maxPrice = prices.length ? Math.max(...prices) : null;
  const avgPrice = prices.length ? prices.reduce((s, v) => s + v, 0) / prices.length : null;
  const paidOnly = filtered.filter((r) => r.sourceType === 'paid' || r.sourceType === 'receipt');
  const lastPaidRec = paidOnly[0] ?? null;

  const cheapestRec = filtered.reduce<PriceRecord | null>((best, curr) => {
    if (!best || curr.normalizedPrice < best.normalizedPrice) return curr;
    return best;
  }, null);

  let variationPct: number | null = null;
  if (filtered.length >= 2 && filtered[filtered.length - 1].normalizedPrice > 0) {
    variationPct =
      ((filtered[0].normalizedPrice - filtered[filtered.length - 1].normalizedPrice) /
        filtered[filtered.length - 1].normalizedPrice) *
      100;
  }

  const confidence: ForecastConfidence =
    last90.length >= 5
      ? 'high'
      : last90.length >= 3
        ? 'medium'
        : last90.length >= 2
          ? 'low'
          : 'insufficient';

  return {
    count: filtered.length,
    paidCount90: last90.length,
    lastPaid: lastPaidRec ? lastPaidRec.normalizedPrice : null,
    lastPaidDate: lastPaidRec ? lastPaidRec.date : null,
    minPrice,
    maxPrice,
    avgPrice,
    median90: med,
    cheapestStore: cheapestRec?.supermarketName ?? null,
    cheapLimit,
    expensiveLimit,
    variationPct,
    normalizedUnit: refUnit,
    confidence,
    classify: (price: number) => {
      if (med === null || cheapLimit === null || expensiveLimit === null || price <= 0) return 'none';
      if (price <= cheapLimit) return 'cheap';
      if (price >= expensiveLimit) return 'expensive';
      return 'normal';
    },
  };
}

/**
 * Generates short, actionable buying intelligence message combining stock + price history.
 */
export function buildPurchaseRecommendation(
  product: Product,
  summary: ProductStockSummary,
  analytics: PriceAnalytics,
  currentPrice?: number,
): string | null {
  const refPrice = currentPrice ?? analytics.lastPaid;
  if (analytics.median90 === null || !refPrice || refPrice <= 0) {
    if (summary.daysRemaining !== null && summary.daysRemaining <= 4) {
      return `Estoque estimado para cerca de ${Math.ceil(summary.daysRemaining)} dia(s). Vale incluir na lista.`;
    }
    return null;
  }

  const priceTier = analytics.classify(refPrice);
  const diffPct = Math.round(((refPrice - analytics.median90) / analytics.median90) * 100);
  const isLowStock =
    summary.status === 'empty' ||
    summary.status === 'critical' ||
    summary.status === 'low' ||
    (summary.daysRemaining !== null && summary.daysRemaining <= 7);
  const isHighStock =
    summary.percentOfIdeal >= 80 || (summary.daysRemaining !== null && summary.daysRemaining >= 20);

  if (isLowStock && priceTier === 'cheap') {
    return `Preço ${Math.abs(diffPct)}% abaixo da sua mediana e estoque baixo${summary.daysRemaining !== null ? ` (${Math.ceil(summary.daysRemaining)} dias)` : ''}. Ótimo momento para repor ou antecipar.`;
  }
  if (isLowStock && priceTier === 'expensive') {
    return `Seu estoque está baixo, mas o preço está ${Math.abs(diffPct)}% acima do habitual. Considere comprar apenas o necessário.`;
  }
  if (isHighStock && priceTier === 'cheap') {
    return `Preço ${Math.abs(diffPct)}% abaixo da mediana. Você já tem bastante em casa${summary.daysRemaining !== null ? ` (~${Math.round(summary.daysRemaining)} dias)` : ''}; avalie espaço e validade antes de antecipar.`;
  }
  if (isHighStock && priceTier === 'expensive') {
    return `Você já possui esse item em casa${summary.daysRemaining !== null ? ` para cerca de ${Math.round(summary.daysRemaining)} dias` : ''} e o preço está ${Math.abs(diffPct)}% acima do normal. Melhor adiar.`;
  }
  return null;
}

/** Stored balance includes expired lots retained for a separate discard action. */
export function confirmedStock(available: number, expired = 0): number {
  if (!Number.isFinite(available) || available < 0) throw new Error('Confira a quantidade disponível.');
  return Number((available + expired).toFixed(4));
}

export function stockFromPackages(closed: number, size: number, percentage: number): number {
  if (!Number.isInteger(closed) || closed < 0 || size <= 0 || percentage < 0 || percentage > 100) {
    throw new Error('Confira as embalagens e o percentual informado.');
  }
  return confirmedStock(size * (closed + percentage / 100));
}

export function splitPackages(available: number, size: number) {
  const units = Number((available / size).toFixed(8));
  const closed = Math.floor(units);
  return { closed, pct: Number(((units - closed) * 100).toFixed(4)) };
}

export function restockTarget(product: Product, available: number, goal = product.idealStock || product.minStock || product.packageSize || 1) {
  const needed = Math.max(0, goal - available);
  if (product.unit === 'un' || product.unit === 'rolo') return Math.ceil(needed - 1e-8) || 0;
  // Keep the real shortfall. At the shelf, different packs may cover the same quantity.
  return Number(needed.toFixed(3));
}

export function remainingToBuy(product: Product, target: number, listItems: ShoppingListItem[]) {
  const planned = listItems.reduce((sum, item) => {
    if (item.productId !== product.id) return sum;
    return sum + convertQuantity(item.quantity, item.unit, product.unit);
  }, 0);
  return Math.max(0, Number((target - planned).toFixed(4)));
}

export function quickAuditProducts(
  products: Product[], batches: StockBatch[], movements: StockMovement[],
  settings: AppSettings, activeListItems: ShoppingListItem[] = [],
): Product[] {
  return products
    .filter((p) => p.autoReplenish && p.idealStock > 0)
    .map((product) => ({ product, summary: computeProductSummary(product, batches, movements, settings) }))
    .filter(({ product, summary }) => {
      if (summary.status !== 'unknown' && !summary.isEstimated) return false;
      const target = restockTarget(product, summary.estimatedAvailableStock);
      return remainingToBuy(product, target, activeListItems) > 0;
    })
    .sort((a, b) =>
      Number(b.summary.isEstimated) - Number(a.summary.isEstimated) ||
      Number(b.product.isFavorite) - Number(a.product.isFavorite) ||
      a.summary.percentOfIdeal - b.summary.percentOfIdeal ||
      b.summary.restockEstimatedCost - a.summary.restockEstimatedCost ||
      a.product.name.localeCompare(b.product.name, 'pt-BR'))
    .slice(0, 3)
    .map(({ product }) => product);
}

export interface SmartSuggestionItem {
  product: Product;
  /** Desired total on the list, before deducting anything already planned. */
  targetQty: number;
  suggestedQty: number;
  unit: UnitCode;
  reason: string;
  estimatedCost: number;
  selected: boolean;
  unconfirmed: boolean;
}

export function generateSmartListSuggestions(
  strategy: ListStrategy,
  periodDays: number,
  products: Product[],
  batches: StockBatch[],
  movements: StockMovement[],
  settings: AppSettings,
  activeListItems: ShoppingListItem[] | Set<string> = [],
): SmartSuggestionItem[] {
  const suggestions: SmartSuggestionItem[] = [];
  for (const product of products) {
    if (!product.autoReplenish) continue;
    if (activeListItems instanceof Set && activeListItems.has(product.id)) continue;
    const summary = computeProductSummary(product, batches, movements, settings);
    const unconfirmed = summary.status === 'unknown';
    const available = summary.estimatedAvailableStock;
    let targetQty = restockTarget(product, available);
    let reason = `Meta de ${formatQty(product.idealStock, product.unit)} · ${formatQty(available, product.unit)} em casa.`;

    if (unconfirmed) {
      if (strategy !== 'ideal') continue;
      reason = 'A conferir · Escolha se quiser comprar a quantidade indicada.';
    } else if (strategy === 'period') {
      if (summary.dailyConsumption) {
        const days = periodDays + settings.safetyStockDays;
        targetQty = restockTarget(product, available, summary.dailyConsumption * days);
        reason = `Cobrir ${periodDays} dias + ${settings.safetyStockDays} de reserva. Saldo de ${formatQty(available, product.unit)}.`;
      } else if (summary.status === 'empty' || summary.belowMin) {
        reason = 'Pouco histórico de consumo. Repor até o ideal.';
      } else continue;
    } else if (strategy === 'low') {
      if (!['empty', 'critical', 'low'].includes(summary.status)) continue;
      reason = summary.status === 'empty' ? 'Acabou em casa.' : `Estoque baixo (${Math.round(summary.percentOfIdeal)}% do ideal).`;
    }
    const suggestedQty = remainingToBuy(product, targetQty, activeListItems instanceof Set ? [] : activeListItems);
    if (suggestedQty <= 0) continue;
    if (suggestedQty < targetQty) {
      reason += ` Já na lista: ${formatQty(targetQty - suggestedQty, product.unit)}.`;
    }
    suggestions.push({
      product, targetQty, suggestedQty, unit: product.unit, reason,
      estimatedCost: suggestedQty * (product.lastPaidPrice || product.averageCost || 0),
      selected: !unconfirmed,
      unconfirmed,
    });
  }
  return suggestions.sort((a, b) => Number(a.unconfirmed) - Number(b.unconfirmed) ||
    a.product.name.localeCompare(b.product.name, 'pt-BR'));
}

export interface ParsedWhatsappItem {
  name: string;
  quantity: number;
  unit: UnitCode;
  matchedProductId?: string;
  issue?: string;
}

/** Prefer an exact match, and never guess between multiple pantry products. */
export function findListProduct(name: string, products: Product[], unit?: UnitCode) {
  const key = normalizeText(name);
  if (key.length < 2) return undefined;
  const exact = products.filter((p) => normalizeText(p.name) === key);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const candidates = products.filter((p) =>
    normalizeText(p.groupKey ?? '') === key || normalizeText(p.name).startsWith(key + ' '));
  if (unit && candidates.length > 1) {
    const compatible = candidates.filter(p => areUnitsCompatible(unit, p.unit));
    if (compatible.length === 1) return compatible[0];
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function parseWhatsappList(rawText: string, products: Product[]): ParsedWhatsappItem[] {
  const results: ParsedWhatsappItem[] = [];
  const unitAliases: Record<string, UnitCode> = {
    kg: 'kg', kilo: 'kg', kilos: 'kg', quilo: 'kg', quilos: 'kg',
    g: 'g', gr: 'g', grama: 'g', gramas: 'g',
    l: 'L', lt: 'L', litro: 'L', litros: 'L', ml: 'ml',
    un: 'un', und: 'un', unid: 'un', unidade: 'un', unidades: 'un',
    rolo: 'rolo', rolos: 'rolo', dz: 'dz', duzia: 'dz', duzias: 'dz',
    m: 'm', metro: 'm', metros: 'm', cm: 'cm',
  };

  for (const raw of rawText.split(/\r?\n/)) {
    const stripped = raw
      .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
      .replace(/^[\s\-*•·✅☑☐✓✔▪▸►]+/gu, '')
      .replace(/^(?:um|uma)\s+/i, '1 ')
      .replace(/^(?=pacote\b|pct\b|caixa\b|cx\b)/i, '1 ')
      .trim();
    if (stripped.length < 2) continue;
    const start = stripped.match(/^(\d+(?:[.,]\d+)?)\s*(x|×|kg|kilos?|quilos?|g|gr|gramas?|l|lt|litros?|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|rolos?|dz|d[úu]zias?|m|metros?|cm)?(?=\s|$)\s*(?:de\s+)?(.+)$/i);
    const end = stripped.match(/^(.+?)[\s\-–:]+(\d+(?:[.,]\d+)?)\s*(x|×|kg|kilos?|quilos?|g|gr|gramas?|l|lt|litros?|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|rolos?|dz|d[úu]zias?|m|metros?|cm)?$/i);
    const name = (start?.[3] ?? end?.[1] ?? stripped).trim();
    if (!name) continue;
    const token = normalizeText(start?.[2] || end?.[3] || '');
    const matched = findListProduct(name, products, unitAliases[token]);
    let quantity = parseNumberBR(start?.[1] ?? end?.[2] ?? '1');
    let unit: UnitCode = unitAliases[token] ?? 'un';
    let issue: string | undefined;
    const packageCount = ['pacote', 'pacotes', 'pct', 'caixa', 'caixas', 'cx'].includes(token);
    if (packageCount || (!unitAliases[token] && matched && !['un', 'rolo', 'dz'].includes(matched.unit))) {
      if (matched && matched.packageSize > 0 && (matched.unit !== 'un' || matched.packageSize > 1)) {
        quantity *= matched.packageSize;
        unit = matched.unit;
      } else {
        issue = 'Qual o tamanho da embalagem? Informe o total na mensagem, por exemplo, 500 g.';
      }
    }
    if (quantity <= 0) issue = 'Informe uma quantidade acima de zero.';
    if (matched && !issue) {
      try {
        quantity = convertQuantity(quantity, unit, matched.unit);
        unit = matched.unit;
      } catch {
        issue = 'Medida incompatível. Informe a quantidade em ' + matched.unit + ' ou em uma medida equivalente.';
      }
    }
    results.push({ name: name.charAt(0).toUpperCase() + name.slice(1), quantity, unit,
      matchedProductId: matched?.id, issue });
  }
  return results;
}

export interface SupermarketBasketComparison {
  supermarket: Supermarket;
  estimatedTotal: number;
  knownCount: number;
  unknownCount: number;
  coveragePct: number;
  lastUpdatedDate: string | null;
  commonBasketTotal: number;
  travelCost: number;
  tripTotal: number;
}

/**
 * Compares the active shopping list across supermarkets using historical prices.
 * Never counts unknown prices as zero.
 */
export function compareListAcrossSupermarkets(
  items: ShoppingListItem[],
  products: Product[],
  supermarkets: Supermarket[],
  priceRecords: PriceRecord[],
  costs: Record<string, number> = {},
): {
  comparisons: SupermarketBasketComparison[];
  commonProductIds: string[];
  fullCoverage: boolean;
  savings: number | null;
  cheapestByProduct: Array<{ productName: string; supermarketName: string; normalizedPrice: number; unitLabel: string }>;
} {
  const pending = items.filter((i) => !i.checked && !i.unavailable && !i.deferred);
  const linkedItems = pending.filter((i) => i.productId);
  if (linkedItems.length === 0 || supermarkets.length === 0) {
    return { comparisons: [], commonProductIds: [], cheapestByProduct: [], fullCoverage: false, savings: null };
  }

  // Latest price per (supermarketId, productId)
  const latestMap = new Map<string, PriceRecord>();
  const today = todayISO();
  const sortedRecs = priceRecords.filter(r => {
    const ref = FAMILY_BASE_MULTIPLIER[r.normalizedUnit as ReferenceUnit];
    const age = daysBetween(r.date, today);
    return ref && age >= 0 && age <= 90 && Number.isFinite(r.normalizedPrice) && r.normalizedPrice > 0 &&
      linkedItems.some(i => i.productId === r.productId && getUnitFamily(i.unit) === ref.family);
  }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt?.localeCompare(a.createdAt));
  for (const r of sortedRecs) {
    if (!r.supermarketId) continue;
    const key = `${r.supermarketId}__${r.productId}`;
    if (!latestMap.has(key)) latestMap.set(key, r);
  }

  // Determine common basket: products known in ALL supermarkets with at least 1 known item
  const activeMarkets = supermarkets.filter((m) =>
    linkedItems.some((it) => latestMap.has(`${m.id}__${it.productId}`)),
  );

  const commonProductIds =
    activeMarkets.length >= 2
      ? linkedItems
          .map((it) => it.productId!)
          .filter((pid, idx, arr) => arr.indexOf(pid) === idx)
          .filter((pid) => activeMarkets.every((m) => latestMap.has(`${m.id}__${pid}`)))
      : [];

  const comparisons: SupermarketBasketComparison[] = supermarkets.map((market) => {
    let estimatedTotal = 0;
    let commonBasketTotal = 0;
    let knownCount = 0;
    let unknownCount = pending.length - linkedItems.length;
    let lastUpdatedDate: string | null = null;

    for (const item of linkedItems) {
      const rec = latestMap.get(`${market.id}__${item.productId}`);
      if (!rec || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
          FAMILY_BASE_MULTIPLIER[rec.normalizedUnit as ReferenceUnit].family !== getUnitFamily(item.unit)) {
        unknownCount++;
        continue;
      }
      knownCount++;
      if (!lastUpdatedDate || rec.date > lastUpdatedDate) {
        lastUpdatedDate = rec.date;
      }
      const basis = FAMILY_BASE_MULTIPLIER[rec.normalizedUnit as ReferenceUnit].baseAmount;
      const itemCost = Math.round(rec.normalizedPrice * convertToBase(item.quantity, item.unit) / basis * 100) / 100;
      estimatedTotal += itemCost;
      if (item.productId && commonProductIds.includes(item.productId)) {
        commonBasketTotal += itemCost;
      }
    }

    const totalItems = pending.length;
    const travel = costs[market.id] ?? market.travelCost ?? 0;
    const travelCost = Number.isFinite(travel) ? Math.max(0, Number(travel.toFixed(2))) : 0;
    return {
      supermarket: market,
      estimatedTotal: Number(estimatedTotal.toFixed(2)),
      travelCost,
      tripTotal: Number((commonBasketTotal + travelCost).toFixed(2)),
      knownCount,
      unknownCount,
      coveragePct: totalItems > 0 ? (knownCount / totalItems) * 100 : 0,
      lastUpdatedDate,
      commonBasketTotal: Number(commonBasketTotal.toFixed(2)),
    };
  });

  const cheapestByProduct: Array<{
    productName: string;
    supermarketName: string;
    normalizedPrice: number;
    unitLabel: string;
  }> = [];

  for (const item of linkedItems) {
    const product = products.find((p) => p.id === item.productId);
    if (!product) continue;
    const ref = defaultReferenceUnit(item.unit);
    const recs = activeMarkets.flatMap(market => {
      const record = latestMap.get(`${market.id}__${product.id}`);
      if (!record) return [];
      const source = FAMILY_BASE_MULTIPLIER[record.normalizedUnit as ReferenceUnit];
      if (source.family !== getUnitFamily(item.unit)) return [];
      return [{ ...record, normalizedPrice: record.normalizedPrice * FAMILY_BASE_MULTIPLIER[ref].baseAmount / source.baseAmount }];
    });
    if (recs.length === 0) continue;
    const best = recs.reduce((b, r) => (r.normalizedPrice < b.normalizedPrice ? r : b), recs[0]);
    cheapestByProduct.push({
      productName: product.name,
      supermarketName: best.supermarketName,
      normalizedPrice: best.normalizedPrice,
      unitLabel: ref,
    });
  }

  comparisons.sort((a, b) => {
    if (a.knownCount === 0 && b.knownCount > 0) return 1;
    if (b.knownCount === 0 && a.knownCount > 0) return -1;
    if (commonProductIds.length > 0) return a.tripTotal - b.tripTotal;
    return a.supermarket.name.localeCompare(b.supermarket.name, 'pt-BR');
  });
  const priced = comparisons.filter(m => m.knownCount > 0);
  const fullCoverage = priced.length >= 2 && priced.every(m => m.unknownCount === 0);
  return {
    comparisons,
    fullCoverage,
    savings: fullCoverage ? Number((priced[1].tripTotal - priced[0].tripTotal).toFixed(2)) : null,
    commonProductIds,
    cheapestByProduct,
  };
}

/**
 * Compresses an image File/Blob into a compact JPEG data URL for offline IndexedDB storage.
 */
export function compressImageFile(
  file: File,
  maxDimension = 640,
  quality = 0.72,
): Promise<{ dataUrl: string; base64: string; mimeType: 'image/jpeg' }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo de imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo não é uma imagem válida.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Não foi possível processar a imagem neste dispositivo.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.split(',')[1] || '';
        resolve({ dataUrl, base64, mimeType: 'image/jpeg' });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function formatShoppingListAsText(
  listName: string,
  items: ShoppingListItem[],
  products: Product[],
  categories: Category[],
): string {
  const lines: string[] = [`Lista: ${listName}`, ''];
  const byCategory = new Map<string, ShoppingListItem[]>();
  for (const item of items) {
    if (item.checked) continue;
    const arr = byCategory.get(item.categoryId) ?? [];
    arr.push(item);
    byCategory.set(item.categoryId, arr);
  }
  const catOrder = new Map(categories.map((c) => [c.id, c]));
  const sortedKeys = [...byCategory.keys()].sort(
    (a, b) => (catOrder.get(a)?.aisleOrder ?? 99) - (catOrder.get(b)?.aisleOrder ?? 99),
  );
  for (const cid of sortedKeys) {
    const cat = catOrder.get(cid);
    lines.push(`${cat?.name ?? 'Outros'}:`);
    for (const item of byCategory.get(cid) ?? []) {
      const p = item.productId ? products.find((x) => x.id === item.productId) : undefined;
      const name = p?.name ?? item.customName ?? 'Item';
      lines.push(`- [ ] ${name} — ${String(item.quantity).replace('.', ',')} ${item.unit}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}
