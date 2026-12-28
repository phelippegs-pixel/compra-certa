import { addToShoppingList, db, recordStockMovement } from '../db/database.ts';
import { confirmedStock, remainingToBuy, type ProductStockSummary } from '../lib/calculations.ts';
import { formatBRL } from '../lib/format.ts';
import type { Product } from '../types/domain.ts';

export async function confirmAvailableStock(
  product: Product,
  summary: ProductStockSummary,
  available: number,
  source: string,
) {
  const total = confirmedStock(available, summary.expiredStock);
  return recordStockMovement({
    productId: product.id,
    quantityDelta: total - product.currentStock,
    setAbsoluteStock: total,
    type: 'correction',
    source,
    markChecked: true,
  });
}

export function estimatedTotal(costs: number[]) {
  const known = costs.filter((price) => price > 0);
  const missing = costs.length - known.length;
  if (!costs.length) return 'Nenhum item';
  if (!known.length) return 'Sem preço';
  const sum = formatBRL(known.reduce((s, n) => s + n, 0));
  return missing ? sum + ' · ' + missing + ' sem preço' : sum;
}

// A target is the desired total on the list, including any quantity already in the cart.
// Re-read it under a write lock so a repeated tap or another tab cannot duplicate demand.
export async function completeRestock(
  listId: string,
  entries: { product: Product; targetQty: number; reason: string }[],
) {
  return db.transaction('rw', [db.shoppingLists, db.shoppingListItems, db.pendingSyncOps], async () => {
    const items = await db.shoppingListItems.where('listId').equals(listId).toArray();
    let count = 0;
    for (const { product, targetQty, reason } of entries) {
      const quantity = remainingToBuy(product, targetQty, items);
      if (quantity <= 0) continue;
      const updated = await addToShoppingList({ listId, product, quantity, reason });
      const index = items.findIndex((item) => item.id === updated.id);
      if (index < 0) items.push(updated);
      else items[index] = updated;
      count++;
    }
    return count;
  });
}
