import 'fake-indexeddb/auto';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, DEFAULT_SETTINGS as settings, ensureDbInitialized, addToShoppingList, recordStockMovement, saveProductEdit } from '../src/db/database.ts';
import {
  computeProductSummary, generateSmartListSuggestions, parseWhatsappList, quickAuditProducts,
  remainingToBuy, splitPackages, stockFromPackages, estimateDailyConsumption,
} from '../src/lib/calculations.ts';
import { completeRestock, confirmAvailableStock, estimatedTotal } from '../src/components/pantryActions.ts';

let pantry;
before(async () => {
  await ensureDbInitialized();
  pantry = await db.products.toArray();
});
after(async () => { await db.delete(); });

const basic = (id) => pantry.find((p) => p.id === 'cb_' + id);
const summary = (p, lots = [], now) => computeProductSummary(p, lots, [], settings, now);

test('a primeira lista deixa os básicos sem contagem desmarcados e não inventa preços', () => {
  const items = generateSmartListSuggestions('ideal', 7, pantry, [], [], settings, []);
  assert.equal(items.length, pantry.length);
  assert.ok(items.length > 0);
  assert.ok(items.every((i) => i.unconfirmed && !i.selected));
  assert.equal(estimatedTotal(items.map((i) => i.estimatedCost)), 'Sem preço');
  assert.match(estimatedTotal([2.5, 0]), /2,50 · 1 sem preço/);
  for (const strategy of ['low', 'period']) {
    assert.equal(generateSmartListSuggestions(strategy, 7, pantry, [], [], settings, []).length, 0);
  }
});

test('conferência curta usa até três incertezas que mudam a compra e desconta o que está na lista', () => {
  const known = { ...basic('arroz'), currentStock: 1, stockConfidence: 'confirmed' };
  const pending = pantry.filter((p) => p.id !== known.id);
  const forecast = { ...basic('leite'), id: 'forecast', currentStock: 1, stockConfidence: 'estimated' };
  const covered = pending.map((p) => ({ productId: p.id, quantity: p.idealStock, unit: p.unit }));
  const products = [known, forecast, ...pending];
  assert.equal(quickAuditProducts(products, [], [], settings).length, 3);
  assert.deepEqual(quickAuditProducts(products, [], [], settings, covered), [forecast]);
});

test('12 L menos oito dias de consumo deixam 4 L, a confirmação conserva 4 L e a compra soma 12 L', async () => {
  const milk = { ...basic('leite'), id: 'milk', currentStock: 12, dailyConsumption: 1, stockConfidence: 'confirmed',
    lastCheckedDate: '2026-03-01T12:00:00Z' };
  await db.products.put(milk);
  const estimate = summary(milk, [], '2026-03-09T12:00:00Z');
  assert.equal(estimate.estimatedAvailableStock, 4);
  await confirmAvailableStock(milk, estimate, estimate.estimatedAvailableStock, 'Conferência');
  const counted = await db.products.get(milk.id);
  assert.equal(summary(counted).estimatedAvailableStock, 4);
  assert.equal(summary(counted).isEstimated, false);
  await recordStockMovement({ productId: milk.id, quantityDelta: 12, type: 'purchase', source: 'Compra' });
  assert.equal((await db.products.get(milk.id)).currentStock, 16);
});

test('uma ficha antiga não sobrescreve uma compra que chegou durante a edição', async () => {
  const initial = { ...basic('leite'), id: 'leite-editado', currentStock: 1, controlMethod: 'manual' };
  await db.products.put(initial);
  await recordStockMovement({ productId: initial.id, quantityDelta: 2, type: 'purchase', source: 'Compra' });
  const edited = { ...initial, name: 'Novo nome' };
  assert.equal(await saveProductEdit(initial, edited, 1), null);
  const latest = await db.products.get(initial.id);
  assert.equal(latest.currentStock, 3);
  assert.equal(latest.name, initial.name);
  const saved = await saveProductEdit(latest, { ...latest, name: edited.name }, 4);
  assert.equal(saved.currentStock, 4);
  assert.equal(saved.name, edited.name);
  assert.equal(await db.stockMovements.where('productId').equals(initial.id).count(), 2);
  await db.products.delete(initial.id);
  assert.equal(await saveProductEdit(saved, edited, 1), null);
  assert.equal(await db.products.get(initial.id), undefined);
});

test('conferência preserva o lote vencido e corrige somente a quantidade disponível', async () => {
  const product = { ...basic('leite'), id: 'milk-batches', currentStock: 10, stockConfidence: 'confirmed' };
  const batches = [
    { id: 'bad', productId: product.id, quantity: 2, expiryDate: '2000-01-01' },
    { id: 'good', productId: product.id, quantity: 8, expiryDate: '2999-01-01' },
  ];
  await db.products.put(product);
  await db.stockBatches.bulkPut(batches);
  await confirmAvailableStock(product, summary(product, batches), 4, 'Contagem sem vencidos');
  assert.equal((await db.stockBatches.get('bad')).quantity, 2);
  assert.equal((await db.stockBatches.get('good')).quantity, 4);
  assert.equal((await db.products.get(product.id)).currentStock, 6);
});

test('duas embalagens fechadas de 500 ml e uma pela metade totalizam 1.250 ml', async () => {
  const product = basic('detergente');
  const total = stockFromPackages(2, product.packageSize, 50);
  assert.equal(total, 1250);
  assert.deepEqual(splitPackages(total, 500), { closed: 2, pct: 50 });
  assert.deepEqual(splitPackages(1000, 500), { closed: 2, pct: 0 });
  await confirmAvailableStock(product, summary(product), total, 'Embalagens');
  const saved = await db.products.get(product.id);
  assert.equal(saved.percentageLevel, 50);
  assert.equal(saved.closedPackagesCount, 2);
  assert.equal(saved.currentStock, total);
});

test('meta de 6 L com 1 L em casa e 2 L na lista acrescenta 3 L uma única vez, mesmo sob toque duplo', async () => {
  const product = { ...basic('leite'), currentStock: 1, idealStock: 6, stockConfidence: 'confirmed' };
  const listId = 'list_principal';
  await addToShoppingList({ listId, product, quantity: 2, unit: 'L' });
  const items = () => db.shoppingListItems.where('listId').equals(listId).toArray();
  const suggest = async () => generateSmartListSuggestions('ideal', 7, [product], [], [], settings, await items());
  const entries = await suggest();
  assert.equal(entries[0].suggestedQty, 3);
  assert.equal(entries[0].targetQty, 5);
  await Promise.all([completeRestock(listId, entries), completeRestock(listId, entries)]);
  assert.equal((await items())[0].quantity, 5);
  assert.deepEqual(await suggest(), []);
  assert.equal(remainingToBuy(product, 5, [{ productId: product.id, quantity: 5000, unit: 'ml', checked: true }]), 0);
});

test('WhatsApp e inclusão manual registram 500 g de arroz como 0,5 kg e rejeitam volume para peso', async () => {
  const product = basic('arroz');
  const [rice, milk, coffee, wrong, unknown] = parseWhatsappList(
    '✅ 500 g de arroz\n- 12L leite integral\n3 pacotes café\nArroz 2 L\num pacote de granola', pantry);
  assert.equal(rice.matchedProductId, product.id);
  assert.equal(rice.unit, 'kg');
  assert.equal(rice.quantity, 0.5);
  assert.equal(milk.quantity, 12);
  assert.equal(milk.unit, 'L');
  assert.equal(parseWhatsappList('2 L de leite', pantry)[0].matchedProductId, basic('leite').id);
  assert.equal(parseWhatsappList('leite', pantry)[0].matchedProductId, undefined);
  assert.equal(coffee.quantity, 1500);
  assert.equal(coffee.unit, 'g');
  assert.match(wrong.issue, /incompatível/);
  assert.match(unknown.issue, /embalagem/);
  const item = await addToShoppingList({ listId: 'manual', product, quantity: 500, unit: 'g' });
  assert.equal(item.quantity, 0.5);
  assert.equal(item.unit, 'kg');
  await assert.rejects(addToShoppingList({ listId: 'manual', product, quantity: 2, unit: 'L' }));
});

test('descartes não aumentam a média de consumo', () => {
  const p = basic('leite');
  const events = [
    { type: 'purchase', timestamp: '2026-01-01', quantityDelta: 12, newStock: 12 },
    { type: 'discard', timestamp: '2026-01-03', quantityDelta: -2 },
    { type: 'purchase', timestamp: '2026-01-11', quantityDelta: 12, previousStock: 0 },
  ].map((event) => ({ ...event, productId: p.id }));
  assert.equal(estimateDailyConsumption(p, events).daily, 1);
});
