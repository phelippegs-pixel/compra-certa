import { db, DEFAULT_SETTINGS, recordStockMovement, rememberReceiptAlias } from './database.ts';
import { computeProductSummary } from '../lib/calculations.ts';
import { same } from '../lib/household.ts';
import { convertQuantity, normalizeUnitPrice } from '../lib/units.ts';
import { packageLabel } from '../lib/content.ts';
import { createId } from '../lib/format.ts';
import type { Product, UnitCode } from '../types/domain.ts';

const rounded = (n: number) => Number(n.toFixed(4));

export async function linkStock(target: Product, source: Product, perUnit: number) {
  if (target.id === source.id || target.mergedIntoId || source.mergedIntoId ||
      !['kg','g','L','ml'].includes(target.unit) || !!target.isDemo !== !!source.isDemo)
    throw new Error('Escolha dois produtos ativos e compatíveis.');
  const size = packageLabel(source.name);
  if (source.unit === 'un' && size) convertQuantity(size.size, size.unit, target.unit);
  const factor = (unit: UnitCode) => source.unit === 'un' && unit === 'un'
    ? perUnit : convertQuantity(1, unit, target.unit);
  const scale = factor(source.unit);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Confira o conteúdo de cada embalagem.');
  await db.transaction('rw', db.tables, async () => {
    for (const p of [target, source]) {
      if (!same(p, await db.products.get(p.id))) throw new Error('O estoque mudou. Confira os saldos antes de juntar.');
    }
    const now = new Date().toISOString();
    const total = async (p: Product) => {
      const lots = await db.stockBatches.where('productId').equals(p.id).toArray();
      const moves = await db.stockMovements.where('productId').equals(p.id).toArray();
      const summary = computeProductSummary(p, lots, moves, DEFAULT_SETTINGS);
      const qty = rounded(summary.estimatedAvailableStock + summary.expiredStock);
      if (p.expiryDate && !lots.length && qty > 0) {
        await db.stockBatches.add({ id: createId('batch'), productId: p.id, quantity: qty, expiryDate: p.expiryDate, createdAt: now });
      }
      if (qty !== p.currentStock) await recordStockMovement({ productId: p.id, type: 'correction', source: 'Consumo estimado antes de juntar',
        quantityDelta: qty - p.currentStock, setAbsoluteStock: qty });
      return qty;
    };
    const base = await total(target);
    const added = rounded(await total(source) * scale);
    await db.stockBatches.where('productId').equals(source.id).modify(b => {
      b.productId = target.id;
      b.quantity = rounded(b.quantity * scale);
      if (b.unitCost) b.unitCost /= scale;
    });
    await recordStockMovement({ productId: source.id, type: 'transfer', quantityDelta: 0, setAbsoluteStock: 0,
      source: 'Unificação com ' + target.name, stockLink: target.id });
    await recordStockMovement({ productId: target.id, type: 'transfer', quantityDelta: added,
      source: 'Unificação de ' + source.name, stockLink: source.id, markChecked: true });
    await db.shoppingListItems.where('productId').equals(source.id).modify(line => {
      const ratio = factor(line.unit);
      line.quantity = rounded(line.quantity * ratio);
      if (line.unitPrice) line.unitPrice /= ratio;
      if (line.estimatedUnitPrice) line.estimatedUnitPrice /= ratio;
      line.unit = target.unit;
      line.productId = target.id;
      line.categoryId = target.categoryId;
    });
    await db.purchaseItems.where('productId').equals(source.id).modify(line => {
      const ratio = factor(line.unit);
      line.quantity = rounded(line.quantity * ratio);
      line.unitPrice /= ratio;
      if (line.packageSize) line.packageSize = rounded(line.packageSize * ratio);
      line.unit = target.unit;
      line.productId = target.id;
    });
    await db.priceRecords.where('productId').equals(source.id).modify(price => {
      price.packageSize = rounded(price.packageSize * factor(price.unit));
      price.unit = target.unit;
      price.productId = target.id;
      const norm = normalizeUnitPrice(price.pricePaid, price.unitsPerPackage, price.packageSize, price.unit);
      price.normalizedPrice = norm.pricePerRefUnit;
      price.normalizedUnit = norm.refUnit;
    });
    await db.receiptAliases.where('productId').equals(source.id).modify({ productId: target.id });
    await rememberReceiptAlias(source.name, target.id);
    const prices = await db.priceRecords.where('productId').equals(target.id).filter(p => p.sourceType !== 'observed').toArray();
    const latest = prices.sort((a,b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
    const x = target.averageCost ?? target.lastPaidPrice, y = source.averageCost ?? source.lastPaidPrice;
    await db.products.update(target.id, {
      linkedBarcodes: [...new Set([...(target.linkedBarcodes ?? []), ...(source.linkedBarcodes ?? []), ...(source.barcode ? [source.barcode] : [])])],
      brandReviews: [...(target.brandReviews ?? []), ...(source.brandReviews ?? [])],
      averageCost: base + added && x && y ? (base*x + added*y/scale)/(base+added) : x ?? (y ? y/scale : undefined),
      ...(latest ? { lastNormalizedPrice: latest.normalizedPrice, lastSupermarketId: latest.supermarketId,
        lastPaidPrice: latest.pricePaid / convertQuantity(latest.packageSize * latest.unitsPerPackage, latest.unit, target.unit) } : {}),
    });
    await db.products.update(source.id, { mergedIntoId: target.id, autoReplenish: false, monitoringEnabled: false });
  });
}
