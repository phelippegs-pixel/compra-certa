import { db, queueSyncOp } from '../db/database.ts';
import type { Product, ShoppingListItem } from '../types/domain.ts';
import { createId } from './format.ts';
import type { Selection } from '../components/OfferPlanner.tsx';

export type Change = { before?: ShoppingListItem; after: ShoppingListItem };

// A delayed blur, an old comparison or Undo must not restore an item that
// someone else has checked out, changed in another tab or edited on a phone.
async function currentLine(snapshot: ShoppingListItem) {
  const current = await db.shoppingListItems.get(snapshot.id);
  const keys = new Set([...Object.keys(snapshot), ...Object.keys(current ?? {})]) as Set<keyof ShoppingListItem>;
  if (!current || [...keys].some(key => current[key] !== snapshot[key])) {
    throw new Error('Este item mudou em outro lugar. Confira a lista atualizada.');
  }
  return current;
}

async function writeLine(change: Change) {
  const { after, before } = change;
  await db.shoppingListItems.put(after);
  await db.shoppingLists.update(after.listId, { updatedAt: new Date().toISOString() });
  await queueSyncOp('shoppingListItem', after.id, before ? 'update' : 'create', after);
  return change;
}

export function editLine(before: ShoppingListItem, patch: Partial<ShoppingListItem>): Promise<Change> {
  return db.transaction('rw', [db.shoppingListItems, db.shoppingLists, db.pendingSyncOps], async () =>
    writeLine({ before, after: { ...await currentLine(before), ...patch } }));
}

export function saveChoice(
  listId: string, item: ShoppingListItem | undefined, product: Product | undefined, selection: Selection, inCart: boolean,
): Promise<Change> {
  return db.transaction('rw', [db.shoppingListItems, db.shoppingLists, db.pendingSyncOps], async () => {
    const before = item && await currentLine(item);
    if (!before && product && await db.shoppingListItems.where('listId').equals(listId)
      .filter(i => i.productId === product.id).first()) {
      throw new Error('Este produto já está na lista. Confira a quantidade antes de trocar.');
    }
    const base = before ?? {
      id: createId('litem'), addedAt: new Date().toISOString(), listId,
      productId: product?.id, categoryId: product?.categoryId ?? 'cat_outros',
    };
    const paid = inCart || Boolean(before?.checked);
    const perUnit = selection.total / selection.quantity;
    return writeLine({ before, after: {
      ...base, brand: selection.brand, customName: product ? undefined : inCart ? before?.customName : selection.name,
      quantity: selection.quantity, unit: selection.unit,
      checked: paid, deferred: false, unavailable: false,
      unitPrice: paid ? perUnit : undefined, isPriceConfirmed: paid, estimatedUnitPrice: perUnit,
      reason: selection.description,
    } });
  });
}

export function undoChange({ before, after }: Change) {
  return db.transaction('rw', [db.shoppingListItems, db.shoppingLists, db.pendingSyncOps], async () => {
    await currentLine(after);
    if (before) {
      await writeLine({ before: after, after: before });
    } else {
      await db.shoppingListItems.delete(after.id);
      await db.shoppingLists.update(after.listId, { updatedAt: new Date().toISOString() });
      await queueSyncOp('shoppingListItem', after.id, 'delete');
    }
  });
}
