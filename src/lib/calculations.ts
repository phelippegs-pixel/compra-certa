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
import { daysBetween, normalizeText, parseNumberBR, todayISO } from './format.ts';
import { defaultReferenceUnit, normalizeUnitPrice } from './units.ts';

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
      const consumed = Math.max(0, prev.newStock - curr.previousStock);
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
  today = todayISO(),
): ProductStockSummary {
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
  const availableStock = Math.max(0, totalStock - expiredStock);

  const { daily, confidence: forecastConfidence } = estimateDailyConsumption(product, movements);

  // Automatic depletion calculation strictly from the last reliable anchor date (never double-counts)
  let estimatedAvailableStock = availableStock;
  let isEstimated = product.stockConfidence === 'estimated';

  if (product.controlMethod === 'auto' && daily && daily > 0 && product.monitoringEnabled) {
    const anchor = product.lastCheckedDate || product.lastUpdatedAt;
    if (anchor) {
      const elapsedDays = Math.max(0, daysBetween(anchor, new Date().toISOString()));
      if (elapsedDays >= 0.5) {
        estimatedAvailableStock = Math.max(0, availableStock - daily * elapsedDays);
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
  const estimatedValue = availableStock * unitCostRef;

  const restockNeededQty = Math.max(0, product.idealStock - estimatedAvailableStock);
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

  // Always compute 90-day median reference from all records for this product (paid & receipt preferred)
  const last90 = records
    .filter((r) => r.productId === product.id && daysBetween(r.date, nowIso) <= 90)
    .map((r) => r.normalizedPrice)
    .filter((p) => p > 0);

  const fallbackAll = records
    .filter((r) => r.productId === product.id)
    .map((r) => r.normalizedPrice)
    .filter((p) => p > 0);

  const med = median(last90.length >= 1 ? last90 : fallbackAll);

  const cheapLimit = med !== null ? med * (1 - settings.priceCheapPct / 100) : null;
  const expensiveLimit = med !== null ? med * (1 + settings.priceExpensivePct / 100) : null;

  const prices = filtered.map((r) => r.normalizedPrice).filter((p) => p > 0);
  const minPrice = prices.length ? Math.min(...prices) : null;
  const maxPrice = prices.length ? Math.max(...prices) : null;
  const avgPrice = prices.length ? prices.reduce((s, v) => s + v, 0) / prices.length : null;
  const paidOnly = filtered.filter((r) => r.sourceType === 'paid' || r.sourceType === 'receipt');
  const lastPaidRec = paidOnly[0] ?? filtered[0] ?? null;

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
    records.filter((r) => r.productId === product.id).length >= 5
      ? 'high'
      : records.filter((r) => r.productId === product.id).length >= 3
        ? 'medium'
        : records.filter((r) => r.productId === product.id).length >= 1
          ? 'low'
          : 'insufficient';

  return {
    count: filtered.length,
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

export interface SmartSuggestionItem {
  product: Product;
  suggestedQty: number;
  unit: UnitCode;
  reason: string;
  estimatedCost: number;
  selected: boolean;
}

export function generateSmartListSuggestions(
  strategy: ListStrategy,
  periodDays: number,
  products: Product[],
  batches: StockBatch[],
  movements: StockMovement[],
  settings: AppSettings,
  existingProductIds: Set<string>,
): SmartSuggestionItem[] {
  const suggestions: SmartSuggestionItem[] = [];

  for (const product of products) {
    if (!product.autoReplenish) continue;
    if (existingProductIds.has(product.id)) continue;

    const summary = computeProductSummary(product, batches, movements, settings);
    const available = summary.estimatedAvailableStock;
    const unitPrice = product.lastPaidPrice || product.averageCost || 0;
    let needed = 0;
    let reason = '';

    if (strategy === 'period') {
      const daily = summary.dailyConsumption;
      if (daily && daily > 0) {
        const safetyQty = daily * settings.safetyStockDays;
        needed = daily * periodDays + safetyQty - available;
        if (needed > 0) {
          reason = `Cobrir ${periodDays} dias + ${settings.safetyStockDays} dia(s) de segurança (você tem ${available.toFixed(1).replace('.', ',')} ${product.unit}).`;
        }
      } else if (summary.status === 'empty' || summary.belowMin) {
        needed = Math.max(product.idealStock - available, product.packageSize || 1);
        reason = 'Sem histórico suficiente de consumo — sugestão baseada no estoque mínimo/ideal.';
      }
    } else if (strategy === 'ideal') {
      if (product.idealStock > 0) {
        needed = product.idealStock - available;
        if (needed > 0) {
          reason = `Completar estoque ideal de ${product.idealStock} ${product.unit} (atual: ${available.toFixed(1).replace('.', ',')} ${product.unit}).`;
        }
      }
    } else if (strategy === 'low') {
      if (summary.status === 'empty' || summary.status === 'critical' || summary.status === 'low') {
        needed = Math.max(product.idealStock - available, product.minStock - available, product.packageSize || 1);
        if (summary.status === 'empty') {
          reason = 'Produto esgotado na despensa.';
        } else if (summary.belowMin) {
          reason = `Abaixo do estoque mínimo de ${product.minStock} ${product.unit}.`;
        } else {
          reason = `Estoque baixo (${Math.round(summary.percentOfIdeal)}% do ideal).`;
        }
      }
    }

    if (needed <= 0.01) continue;

    // Round cleanly to package sizes when applicable (avoid negative or fractional absurd values)
    const step = product.controlMethod === 'manual' || product.unit === 'un' ? 1 : product.packageSize > 0 ? Math.min(product.packageSize, 1) : 0.5;
    let roundedQty = needed;
    if (product.unit === 'un' || product.unit === 'rolo' || product.unit === 'dz') {
      roundedQty = Math.ceil(needed);
    } else if (product.unit === 'g' || product.unit === 'ml') {
      const pack = product.packageSize > 0 ? product.packageSize : 100;
      roundedQty = Math.ceil(needed / pack) * pack;
    } else {
      roundedQty = Math.ceil(needed / step) * step;
    }

    suggestions.push({
      product,
      suggestedQty: Math.max(0, Number(roundedQty.toFixed(2))),
      unit: product.unit,
      reason,
      estimatedCost: roundedQty * unitPrice,
      selected: true,
    });
  }

  return suggestions.sort((a, b) => a.product.name.localeCompare(b.product.name, 'pt-BR'));
}

export interface ParsedWhatsappItem {
  name: string;
  quantity: number;
  unit: UnitCode;
  matchedProductId?: string;
}

/**
 * Parses grocery lists pasted from WhatsApp containing emojis, bullets, and quantities.
 */
export function parseWhatsappList(rawText: string, products: Product[]): ParsedWhatsappItem[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  const results: ParsedWhatsappItem[] = [];
  const unitAliases: Record<string, UnitCode> = {
    kg: 'kg',
    kilo: 'kg',
    quilo: 'kg',
    quilos: 'kg',
    g: 'g',
    gr: 'g',
    grama: 'g',
    gramas: 'g',
    l: 'L',
    lt: 'L',
    litro: 'L',
    litros: 'L',
    ml: 'ml',
    un: 'un',
    und: 'un',
    unid: 'un',
    unidade: 'un',
    unidades: 'un',
    pct: 'un',
    pacote: 'un',
    pacotes: 'un',
    cx: 'un',
    caixa: 'un',
    rolo: 'rolo',
    rolos: 'rolo',
    dz: 'dz',
    duzia: 'dz',
    dúzia: 'dz',
    m: 'm',
    metro: 'm',
    metros: 'm',
    cm: 'cm',
  };

  for (const raw of lines) {
    // Remove leading bullets, checkboxes, emojis
    const stripped = raw
      .replace(/^[\s\-*•·✅☑☐✓✔▪▸►]+/gu, '')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .trim();
    if (!stripped) continue;

    let quantity = 1;
    let unit: UnitCode = 'un';
    let name = stripped;

    // Pattern 1: "2 kg arroz" or "12L leite" or "3x café"
    const mStart = stripped.match(/^(\d+(?:[.,]\d+)?)\s*(x|×|kg|kilos?|quilos?|g|gr|gramas?|l|lt|litros?|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|rolos?|dz|d[úu]zia|m|metros?|cm)?\b\s*(?:de\s+)?(.+)$/i);
    // Pattern 2: "Arroz 5kg" or "Leite - 12 L"
    const mEnd = stripped.match(/^(.+?)[\s\-–:]+(\d+(?:[.,]\d+)?)\s*(x|×|kg|kilos?|quilos?|g|gr|gramas?|l|lt|litros?|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|rolos?|dz|d[úu]zia|m|metros?|cm)?$/i);

    if (mStart && mStart[3] && mStart[3].trim().length >= 2) {
      quantity = parseNumberBR(mStart[1]) || 1;
      const uRaw = (mStart[2] || '').toLowerCase();
      unit = unitAliases[uRaw] ?? 'un';
      name = mStart[3].trim();
    } else if (mEnd && mEnd[1] && mEnd[1].trim().length >= 2) {
      name = mEnd[1].trim();
      quantity = parseNumberBR(mEnd[2]) || 1;
      const uRaw = (mEnd[3] || '').toLowerCase();
      unit = unitAliases[uRaw] ?? 'un';
    }

    const normName = normalizeText(name);
    const matched = products.find((p) => {
      const pn = normalizeText(p.name);
      return pn === normName || pn.includes(normName) || normName.includes(pn);
    });

    results.push({
      name: name.charAt(0).toUpperCase() + name.slice(1),
      quantity: Math.max(0.01, quantity),
      unit: matched ? (unit === 'un' ? matched.unit : unit) : unit,
      matchedProductId: matched?.id,
    });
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
): {
  comparisons: SupermarketBasketComparison[];
  commonProductIds: string[];
  cheapestByProduct: Array<{ productName: string; supermarketName: string; normalizedPrice: number; unitLabel: string }>;
} {
  const linkedItems = items.filter((i) => i.productId);
  if (linkedItems.length === 0 || supermarkets.length === 0) {
    return { comparisons: [], commonProductIds: [], cheapestByProduct: [] };
  }

  // Latest price per (supermarketId, productId)
  const latestMap = new Map<string, PriceRecord>();
  const sortedRecs = [...priceRecords].sort((a, b) => b.date.localeCompare(a.date));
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
    let unknownCount = 0;
    let lastUpdatedDate: string | null = null;

    for (const item of linkedItems) {
      const rec = latestMap.get(`${market.id}__${item.productId}`);
      if (!rec) {
        unknownCount++;
        continue;
      }
      knownCount++;
      if (!lastUpdatedDate || rec.date > lastUpdatedDate) {
        lastUpdatedDate = rec.date;
      }
      const norm = normalizeUnitPrice(item.quantity, 1, 1, item.unit);
      const refMeta =
        norm.refUnit === 'kg' || norm.refUnit === 'L'
          ? 1000
          : norm.refUnit === '100 g' || norm.refUnit === '100 ml'
            ? 100
            : 1;
      const itemCost = (rec.normalizedPrice / refMeta) * norm.totalBaseAmount;
      estimatedTotal += itemCost;
      if (item.productId && commonProductIds.includes(item.productId)) {
        commonBasketTotal += itemCost;
      }
    }

    const totalItems = linkedItems.length;
    return {
      supermarket: market,
      estimatedTotal,
      knownCount,
      unknownCount,
      coveragePct: totalItems > 0 ? (knownCount / totalItems) * 100 : 0,
      lastUpdatedDate,
      commonBasketTotal,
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
    const recs = sortedRecs.filter((r) => r.productId === product.id);
    if (recs.length === 0) continue;
    const best = recs.reduce((b, r) => (r.normalizedPrice < b.normalizedPrice ? r : b), recs[0]);
    cheapestByProduct.push({
      productName: product.name,
      supermarketName: best.supermarketName,
      normalizedPrice: best.normalizedPrice,
      unitLabel: best.normalizedUnit,
    });
  }

  return {
    comparisons: comparisons.sort((a, b) => {
      if (a.knownCount === 0 && b.knownCount > 0) return 1;
      if (b.knownCount === 0 && a.knownCount > 0) return -1;
      if (commonProductIds.length > 0) return a.commonBasketTotal - b.commonBasketTotal;
      return a.estimatedTotal - b.estimatedTotal;
    }),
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
