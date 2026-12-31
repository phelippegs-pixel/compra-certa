import { createId, normalizeText, todayISO } from '../lib/format.ts';
import { convertQuantity, UNIT_MAP } from '../lib/units.ts';
import type {
  ParsedReceiptData, ParsedReceiptItem, Product, Purchase, PurchaseItem, UnitCode,
} from '../types/domain.ts';
import {
  addPriceRecord, db, isReceiptAlreadyImported, queueSyncOp, recordStockMovement, rememberReceiptAlias,
} from './database.ts';

// Round only at the line total. A price per gram can have more than two decimal places.
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const stockQty = (value: number) => Number(value.toFixed(4));

function quantity(amount: number, from: UnitCode, to: UnitCode, name: string) {
  if (!UNIT_MAP[from] || !UNIT_MAP[to]) throw new Error('Confira a unidade de ' + name + '.');
  let qty: number;
  try {
    qty = stockQty(convertQuantity(amount, from, to));
  } catch {
    throw new Error('Confira a quantidade de ' + name + ' em ' + to + '. Não é possível converter ' + from + ' automaticamente.');
  }
  if (!Number.isFinite(qty) || qty <= 0) throw new Error('Confira a quantidade de ' + name + '.');
  return qty;
}

async function marketFor(name: string, marketId?: string, cnpj?: string) {
  const selected = marketId && await db.supermarkets.get(marketId);
  if (selected && normalizeText(selected.name) === normalizeText(name)) return selected;
  const found = await db.supermarkets.filter(m => normalizeText(m.name) === normalizeText(name)).first();
  if (found) return found;
  const market = { id: createId('mkt'), name, cnpj, createdAt: new Date().toISOString() };
  await db.supermarkets.add(market);
  return market;
}

export async function finalizeShoppingSession(params: {
  listId: string;
  supermarketId?: string;
  supermarketName: string;
  keepUnavailableInList: boolean;
  responsibleMemberId?: string;
  checkoutTotal?: number;
}): Promise<Purchase> {
  // Serialize the read of checked rows with their removal, including across tabs.
  return db.transaction('rw', db.tables, async () => {
    const items = await db.shoppingListItems.where('listId').equals(params.listId).toArray();
    const bought = items.filter(i => i.checked && !i.unavailable && !i.deferred);
    if (!bought.length) throw new Error('Marque pelo menos um produto antes de finalizar.');
    const total = params.checkoutTotal;
    if (total !== undefined && (!Number.isFinite(total) || money(total) <= 0)) {
      throw new Error('Informe o total pago ou deixe o campo vazio.');
    }
    const market = await marketFor(params.supermarketName.trim() || 'Supermercado', params.supermarketId);
    const now = new Date().toISOString();
    const purchase: Purchase = {
      id: createId('pur'),
      idempotencyKey: 'shop:' + params.listId + ':' + bought.map(item => item.id).sort().join(','),
      supermarketId: market.id, supermarketName: market.name, purchaseDate: todayISO(),
      totalAmount: 0, totalPending: false, discountTotal: 0, itemCount: bought.length,
      source: 'shopping_mode', listId: params.listId, createdAt: now,
    };
    if (await db.purchases.where('idempotencyKey').equals(purchase.idempotencyKey).first()) {
      throw new Error('Essa compra já foi finalizada.');
    }

    for (const item of bought) {
      const product = item.productId ? await db.products.get(item.productId) : undefined;
      if (item.productId && !product) throw new Error('Produto removido da despensa. Confira a lista.');
      const name = product?.name || item.customName || 'Item';
      const unit = product?.unit ?? item.unit;
      const qty = quantity(item.quantity, item.unit, unit, name);
      const lineTotal = item.isPriceConfirmed && item.unitPrice && item.unitPrice > 0
        ? money(item.unitPrice * item.quantity) : 0;
      if (!Number.isFinite(lineTotal)) throw new Error('Confira o preço de ' + name + '.');
      purchase.totalAmount = money(purchase.totalAmount + lineTotal);
      if (!lineTotal && total === undefined) purchase.totalPending = true;

      const line: PurchaseItem = {
        id: createId('pitem'), purchaseId: purchase.id, productId: product?.id,
        brand: item.brand ?? product?.brand, productName: name, categoryId: item.categoryId, quantity: qty, unit,
        packageSize: product?.packageSize ?? 1, unitPrice: lineTotal / qty,
        discount: 0, totalPrice: lineTotal, pricePending: !lineTotal,
      };
      await db.purchaseItems.add(line);
      if (!product) continue;
      await recordStockMovement({
        productId: product.id, quantityDelta: qty, type: 'purchase',
        source: 'Compra em ' + market.name, unitPrice: line.unitPrice || undefined,
        responsibleMemberId: params.responsibleMemberId,
        idempotencyKey: 'mov:' + purchase.id + ':' + item.id,
      });
      if (lineTotal) {
        await addPriceRecord({
          productId: product.id, supermarketId: market.id, supermarketName: market.name,
          brand: line.brand, date: purchase.purchaseDate, pricePaid: lineTotal,
          packageSize: qty, unit, sourceType: 'paid', purchaseId: purchase.id,
          idempotencyKey: 'price:' + purchase.id + ':' + item.id,
        });
      }
    }

    if (total !== undefined) purchase.totalAmount = money(total);
    await db.purchases.add(purchase);
    for (const item of items) {
      if (!item.deferred && (bought.includes(item) || !params.keepUnavailableInList)) {
        await db.shoppingListItems.delete(item.id);
      } else {
        await db.shoppingListItems.update(item.id, { checked: false, unavailable: false, deferred: false });
      }
    }
    await db.shoppingLists.update(params.listId, { status: 'active', updatedAt: now });
    await queueSyncOp('purchase', purchase.id, 'create', purchase);
    return purchase;
  });
}

export function receiptLineTotal(row: ParsedReceiptItem) {
  return money(row.totalPrice || row.unitPrice * row.quantity || 0);
}

interface Reconciliation {
  product?: Product;
  name: string;
  unit: UnitCode;
  oldQty: number;
  oldTotal: number;
  oldPending: boolean;
  qty: number;
  total: number;
  discount: number;
  indexes: number[];
}

// Group repeated receipt rows so all quantities count and no two identical prices collide.
// The UI previews exactly the same comparison the write transaction will recalculate.
export function compareReceipt(data: ParsedReceiptData, original: PurchaseItem[], products: Product[]) {
  const groups = new Map<string, Reconciliation>();
  const byId = new Map(products.map(p => [p.id, p]));
  function groupFor(id: string | undefined, label: string, unit: UnitCode) {
    const product = id ? byId.get(id) : undefined;
    const name = product?.name || label.trim();
    if (id && (!product || product.mergedIntoId)) throw new Error('Revise a associação de ' + name + ' com a despensa.');
    if (!name) throw new Error('Preencha o nome ou selecione um produto da despensa.');
    const key = id || 'new:' + normalizeText(name) + ':' + unit;
    let group = groups.get(key);
    if (!group) {
      group = {
        product, name, unit: product?.unit ?? unit, oldQty: 0, oldTotal: 0, oldPending: false,
        qty: 0, total: 0, discount: 0, indexes: [],
      };
      groups.set(key, group);
    }
    return group;
  }
  for (const item of original) {
    const g = groupFor(item.productId, item.productName, item.unit);
    g.oldQty = stockQty(g.oldQty + quantity(item.quantity, item.unit, g.unit, g.name));
    g.oldTotal = money(g.oldTotal + item.totalPrice);
    if (item.pricePending || !item.totalPrice) g.oldPending = true;
  }
  data.items.forEach((row, index) => {
    if (row.include === false) return;
    const g = groupFor(row.matchedProductId, row.suggestedProductName || row.rawName || '', row.unit);
    const line = receiptLineTotal(row);
    if (!Number.isFinite(line) || line <= 0) throw new Error('Informe o valor total de ' + g.name + '.');
    g.qty = stockQty(g.qty + quantity(row.quantity, row.unit, g.unit, g.name));
    g.total = money(g.total + line);
    g.discount = money(g.discount + (row.discount || 0));
    g.indexes.push(index);
  });
  const lines = [...groups.values()];
  if (!lines.some(g => g.qty)) throw new Error('Inclua pelo menos um item do cupom.');
  return {
    lines,
    differences: lines.filter(g => g.oldQty !== g.qty || g.oldTotal !== g.total || g.oldPending),
    sum: money(lines.reduce((sum, g) => sum + g.total, 0)),
  };
}

function newProductFor(g: Reconciliation, row: ParsedReceiptItem, now: string): Product {
  return {
    id: createId('prod'), name: g.name, categoryId: 'cat_outros',
    locationId: row.targetLocationId || 'loc_despensa',
    packageSize: row.packageContent?.size ?? row.quantity, unit: g.unit, unitsPerPackage: 1, currentStock: 0,
    minStock: 0, idealStock: g.qty, controlMethod: 'auto', stockConfidence: 'confirmed',
    lastUpdatedAt: now, isFavorite: false, autoReplenish: true, monitoringEnabled: true,
    createdAt: now,
  };
}

export async function importReceipt(args: {
  data: ParsedReceiptData;
  receiptId: string;
  linkedPurchaseId?: string;
  confirmRemovals?: boolean;
}): Promise<Purchase> {
  const { data, receiptId, linkedPurchaseId } = args;
  const key = (data.accessKey || '').replace(/\D/g, '');
  if (key && key.length !== 44) throw new Error('Confira os 44 dígitos da chave ou deixe o campo vazio.');
  if (!receiptId) throw new Error('Identificação do cupom ausente.');
  if (data.totalAmount < 0 || !Number.isFinite(data.totalAmount)) throw new Error('Confira o total do cupom.');
  return db.transaction('rw', db.tables, async () => {
    const saved = await db.receipts.get(receiptId);
    if (saved?.status === 'imported' || await isReceiptAlreadyImported(key)) {
      throw new Error('Este cupom já foi importado.');
    }
    const original = linkedPurchaseId ? await db.purchases.get(linkedPurchaseId) : undefined;
    if (linkedPurchaseId && (!original || original.receiptId || original.accessKey || original.source === 'receipt')) {
      throw new Error('Esta compra não está mais disponível para conferência.');
    }
    const oldItems = original ? await db.purchaseItems.where('purchaseId').equals(original.id).toArray() : [];
    const { lines, differences, sum } = compareReceipt(data, oldItems, await db.products.toArray());
    if (differences.some(g => !g.qty) && !args.confirmRemovals) {
      throw new Error('Confira os itens da compra ausentes no cupom antes de removê-los.');
    }
    const now = new Date().toISOString();
    const market = await marketFor(data.supermarketName.trim() || original?.supermarketName || 'Supermercado', original?.supermarketId, data.cnpj);
    const purchase: Purchase = {
      ...original,
      id: original?.id ?? createId('pur'),
      idempotencyKey: original?.idempotencyKey ?? (key ? 'nfce:' + key : 'receipt:' + receiptId),
      supermarketId: market.id, supermarketName: market.name,
      purchaseDate: data.purchaseDate || original?.purchaseDate || todayISO(),
      totalAmount: money(data.totalAmount || sum), totalPending: false,
      discountTotal: data.discountTotal || 0,
      itemCount: lines.filter(g => g.qty > 0).length,
      source: original?.source ?? 'receipt', accessKey: key || undefined, receiptId,
      createdAt: original?.createdAt ?? now,
    };
    if (original) {
      await db.purchaseItems.where('purchaseId').equals(original.id).delete();
      await db.priceRecords.filter(price => price.purchaseId === original.id).delete();
    }
    await db.purchases.put(purchase);
    for (const g of lines) {
      // Free-text shopping list entries did not put anything into inventory at checkout.
      if (!g.product && !g.qty) continue;
      const product = g.product ?? newProductFor(g, data.items[g.indexes[0]], now);
      if (!g.product) await db.products.add(product);
      const prior = oldItems.filter(i => i.productId === product.id);
      const brand = prior.length ? (prior.every(i => i.brand === prior[0].brand) ? prior[0].brand : '') : product.brand;
      const delta = stockQty(g.qty - (g.product ? g.oldQty : 0));
      const unitPrice = g.qty ? g.total / g.qty : undefined;
      if (delta) {
        const movement = await recordStockMovement({
          productId: product.id, quantityDelta: delta,
          type: g.product && g.oldQty ? 'correction' : 'purchase',
          source: 'Cupom de ' + market.name, unitPrice,
          idempotencyKey: 'receipt-mov:' + receiptId + ':' + product.id,
        });
        if (!movement || movement.quantityDelta !== delta) {
          throw new Error('Saldo insuficiente para corrigir ' + g.name + '. Confira a despensa.');
        }
      }
      if (g.qty && unitPrice) {
        for (const idx of g.indexes) {
          const raw = data.items[idx].rawName;
          if (raw?.trim()) await rememberReceiptAlias(raw, product.id);
        }
        await db.purchaseItems.add({
          id: createId('pitem'), purchaseId: purchase.id, productId: product.id,
          brand, productName: product.name, categoryId: product.categoryId, quantity: g.qty,
          unit: g.unit, packageSize: product.packageSize, unitPrice, discount: g.discount,
          totalPrice: g.total, pricePending: false,
        });
        // One stock balance, separate price observations for the actual package sizes.
        const packs = new Map<number, { count: number; paid: number }>();
        for (const index of g.indexes) {
          const row = data.items[index];
          const count = row.packageContent?.count ?? 1;
          const size = quantity(row.quantity / count, row.unit, g.unit, g.name);
          const pack = packs.get(size) ?? { count: 0, paid: 0 };
          pack.count += count;
          pack.paid = money(pack.paid + receiptLineTotal(row));
          packs.set(size, pack);
        }
        for (const [size, pack] of packs) {
          await addPriceRecord({
            productId: product.id, supermarketId: market.id, supermarketName: market.name,
            brand, date: purchase.purchaseDate, pricePaid: pack.paid,
            packageSize: size, unitsPerPackage: pack.count, unit: g.unit, sourceType: 'receipt', purchaseId: purchase.id,
            idempotencyKey: 'receipt-price:' + receiptId + ':' + product.id + ':' + size,
          });
        }
      }
      // A later receipt can correct a price without changing the physical stock.
      // Keep the last paid reference chronological even when reconciling an older order.
      const prices = await db.priceRecords.where('productId').equals(product.id)
        .filter(r => r.sourceType !== 'observed').toArray();
      const last = prices.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
      const patch: Partial<Product> = {
        lastPaidPrice: last ? last.pricePaid / convertQuantity(last.packageSize * last.unitsPerPackage, last.unit, product.unit) : undefined,
        lastNormalizedPrice: last?.normalizedPrice, lastSupermarketId: last?.supermarketId,
      };
      if (g.product && g.oldQty && (g.oldTotal !== g.total || delta || g.oldPending)) {
        const balance = (await db.products.get(product.id))!.currentStock;
        const priorCost = product.averageCost || product.lastPaidPrice || 0;
        const baseQty = Math.max(0, balance - g.qty);
        const baseCost = g.oldPending ? baseQty * priorCost : Math.max(0, (baseQty + g.oldQty) * priorCost - g.oldTotal);
        if (balance > 0) patch.averageCost = (baseCost + Math.min(balance, g.qty) * (unitPrice ?? 0)) / balance;
      }
      await db.products.update(product.id, patch);
    }
    await db.receipts.put({
      id: receiptId, createdAt: saved?.createdAt ?? now, images: saved?.images ?? [],
      status: 'imported', importedAt: now, linkedPurchaseId: purchase.id,
      accessKey: key || undefined, supermarketName: market.name, purchaseDate: purchase.purchaseDate,
      totalAmount: purchase.totalAmount, cnpj: data.cnpj || undefined,
    });
    await queueSyncOp('purchase', purchase.id, original ? 'update' : 'create', purchase);
    return purchase;
  });
}
