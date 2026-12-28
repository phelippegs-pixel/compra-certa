import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, finalizeShoppingSession } from '../src/db/database.ts';
import { importReceipt } from '../src/db/checkout.ts';
import { todayISO } from '../src/lib/format.ts';

const session = { listId: 'lista', supermarketName: 'Mercadinho', keepUnavailableInList: false };
const cart = {
  id: 'item', listId: 'lista', productId: 'mucarela', categoryId: 'frios',
  quantity: 500, unit: 'g', checked: true, unavailable: false, isPriceConfirmed: true, unitPrice: 0.024,
};
const product = {
  id: 'mucarela', name: 'Muçarela', unit: 'g', packageSize: 500, categoryId: 'frios',
  controlMethod: 'manual', currentStock: 0, stockConfidence: 'confirmed',
};
const row = {
  rawName: 'MUC FAT', suggestedProductName: 'Muçarela', matchedProductId: product.id,
  quantity: 0.5, unit: 'kg', unitPrice: 24, totalPrice: 12, discount: 0, confidence: 'high',
};
const receipt = {
  supermarketName: session.supermarketName, accessKey: '1'.repeat(44), purchaseDate: todayISO(),
  totalAmount: 12, items: [row], warnings: [],
};

beforeEach(async () => {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
    await db.products.add(product);
    await db.shoppingLists.add({ id: 'lista', status: 'shopping' });
    await db.shoppingListItems.add(cart);
  });
});

after(() => db.close());

test('dois fechamentos simultâneos gravam apenas uma compra e preservam os adiados', async () => {
  await db.shoppingListItems.bulkAdd([
    { ...cart, id: 'adiado', checked: false, deferred: true },
    { ...cart, id: 'faltou', checked: false, unavailable: true },
  ]);
  const results = await Promise.allSettled([finalizeShoppingSession(session), finalizeShoppingSession(session)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(await db.purchases.count(), 1);
  assert.equal((await db.products.get(product.id)).currentStock, 500);
  assert.equal((await db.priceRecords.toArray())[0].normalizedPrice, 24);
  assert.equal((await db.shoppingLists.get('lista')).status, 'active');
  assert.deepEqual((await db.shoppingListItems.toArray()).map(i => [i.id, i.checked, i.deferred]),
    [['adiado', false, false]]);
});

test('cupom salvo offline e vinculado confirma sem duplicar estoque, preço ou gasto', async () => {
  const purchase = await finalizeShoppingSession(session);
  const pending = {
    id: 'foto', status: 'pending_offline', linkedPurchaseId: purchase.id,
    images: [{ mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,YQ==' }],
  };
  await db.receipts.add(pending);
  const result = await importReceipt({ receiptId: 'foto', linkedPurchaseId: purchase.id, data: receipt });
  assert.equal(result.id, purchase.id);
  assert.equal(result.totalAmount, 12);
  assert.equal((await db.receipts.get('foto')).status, 'imported');
  assert.equal(await db.purchases.count(), 1);
  assert.equal(await db.stockMovements.count(), 1);
  assert.equal((await db.products.get(product.id)).currentStock, 500);
  assert.equal(await db.priceRecords.count(), 1);
  assert.equal((await db.purchaseItems.toArray())[0].quantity, 500);
  await assert.rejects(importReceipt({ receiptId: 'outra', data: receipt }), /já foi importado/);
  await assert.rejects(importReceipt({ receiptId: 'foto', data: { ...receipt, accessKey: '' } }), /já foi importado/);
  assert.equal(await db.purchases.count(), 1);
});

test('preço estimado fica pendente e o cupom corrige só o valor sem movimentar estoque', async () => {
  await db.shoppingListItems.update(cart.id, { isPriceConfirmed: false, estimatedUnitPrice: 0.03 });
  const purchase = await finalizeShoppingSession(session);
  assert.equal(purchase.totalPending, true);
  assert.equal((await db.purchaseItems.toArray())[0].pricePending, true);
  assert.equal(await db.priceRecords.count(), 0);
  const confirmed = await importReceipt({ receiptId: 'foto', linkedPurchaseId: purchase.id, data: receipt });
  assert.equal(confirmed.totalPending, false);
  assert.equal(confirmed.totalAmount, 12);
  assert.equal((await db.purchaseItems.toArray())[0].pricePending, false);
  assert.equal(await db.stockMovements.count(), 1);
  assert.equal((await db.products.get(product.id)).averageCost, 0.024);
  assert.equal((await db.products.get(product.id)).lastPaidPrice, 0.024);
});

test('total informado no caixa não transforma uma estimativa em preço pago', async () => {
  await db.shoppingListItems.update(cart.id, { isPriceConfirmed: false, estimatedUnitPrice: 0.03 });
  const purchase = await finalizeShoppingSession({ ...session, checkoutTotal: 13.49 });
  assert.equal(purchase.totalPending, false);
  assert.equal(purchase.totalAmount, 13.49);
  assert.equal((await db.purchaseItems.toArray())[0].pricePending, true);
  assert.equal(await db.priceRecords.count(), 0);
});

test('linhas iguais da nota são somadas e o saldo recebe somente a diferença', async () => {
  const purchase = await finalizeShoppingSession(session);
  const part = { ...row, unit: 'g', quantity: 300, totalPrice: 10 };
  const data = { ...receipt, items: [part, part], totalAmount: 20 };
  await importReceipt({ receiptId: 'r', linkedPurchaseId: purchase.id, data });
  assert.equal((await db.products.get(product.id)).currentStock, 600);
  assert.deepEqual((await db.stockMovements.toArray()).map(m => m.quantityDelta).sort(), [100, 500]);
  assert.equal((await db.purchases.toArray())[0].totalAmount, 20);
  assert.equal(await db.priceRecords.count(), 1);
  assert.equal((await db.priceRecords.toArray())[0].pricePaid, 20);
});

test('cupom de outra compra na mesma loja e data não se vincula sozinho', async () => {
  await finalizeShoppingSession(session);
  await importReceipt({ receiptId: 'nova', data: receipt });
  assert.equal(await db.purchases.count(), 2);
  assert.equal((await db.products.get(product.id)).currentStock, 1000);
});

test('itens ausentes no cupom exigem confirmação antes da baixa', async () => {
  const purchase = await finalizeShoppingSession(session);
  const other = { ...row, matchedProductId: '', suggestedProductName: 'Queijo prato', rawName: 'PRATO' };
  const args = { data: { ...receipt, items: [other] }, linkedPurchaseId: purchase.id, receiptId: 'r' };
  await assert.rejects(importReceipt(args), /ausentes/);
  assert.equal((await db.products.get(product.id)).currentStock, 500);
  await importReceipt({ ...args, confirmRemovals: true });
  assert.equal((await db.products.get(product.id)).currentStock, 0);
  assert.equal((await db.products.filter(p => p.name === 'Queijo prato').first()).currentStock, 0.5);
});

test('falha em uma segunda linha desfaz compra, preço, movimentação e exclusão da lista', async () => {
  await db.shoppingListItems.add({ ...cart, id: 'segunda', unit: 'L' });
  await assert.rejects(finalizeShoppingSession(session), /converter/);
  assert.equal(await db.purchases.count(), 0);
  assert.equal(await db.purchaseItems.count(), 0);
  assert.equal(await db.stockMovements.count(), 0);
  assert.equal(await db.priceRecords.count(), 0);
  assert.equal((await db.products.get(product.id)).currentStock, 0);
  assert.equal(await db.shoppingListItems.count(), 2);
});

test('falha de saldo na conferência reverte a remoção das linhas e preços originais', async () => {
  const purchase = await finalizeShoppingSession(session);
  await db.products.update(product.id, { currentStock: 0 });
  const data = { ...receipt, items: [{ ...row, quantity: 0.3, totalPrice: 8 }], totalAmount: 8 };
  await assert.rejects(importReceipt({ data, receiptId: 'r', linkedPurchaseId: purchase.id }), /Saldo insuficiente/);
  assert.equal((await db.purchases.get(purchase.id)).totalAmount, 12);
  assert.equal((await db.purchaseItems.toArray())[0].quantity, 500);
  assert.equal((await db.priceRecords.toArray())[0].pricePaid, 12);
  assert.equal(await db.receipts.count(), 0);
});
