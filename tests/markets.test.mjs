import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareListAcrossSupermarkets, computePriceAnalytics } from '../src/lib/calculations.ts';
import { todayISO } from '../src/lib/format.ts';

const stores = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const rice = { productId: 'rice', quantity: 5, unit: 'kg' };
const cheese = { productId: 'cheese', quantity: 500, unit: 'g' };
const price = (supermarketId, productId, normalizedPrice, normalizedUnit = 'kg') => ({
  supermarketId, productId, normalizedPrice, normalizedUnit, date: todayISO(), sourceType: 'paid',
});
const quotes = [price('a', 'rice', 6), price('b', 'rice', 6.5), price('a', 'cheese', 24), price('b', 'cheese', 2.5, '100 g')];

test('a cesta usa as quantidades da lista e converte kg, g e preços por 100 g', () => {
  const single = compareListAcrossSupermarkets([rice], [], stores, quotes);
  assert.equal(single.comparisons[0].estimatedTotal, 30);
  const result = compareListAcrossSupermarkets([rice, cheese], [{ id: 'cheese', name: 'Muçarela' }], stores, quotes);
  assert.equal(result.cheapestByProduct[0].normalizedPrice, 24);
  assert.equal(result.cheapestByProduct[0].unitLabel, 'kg');
  assert.deepEqual(result.comparisons.map(m => m.estimatedTotal), [42, 45]);
  assert.equal(result.savings, 3);
  assert.equal(result.fullCoverage, true);
});

test('o custo compartilhado da ida e volta pode mudar a melhor loja ou produzir empate', () => {
  const local = [{ ...stores[0], travelCost: 6.3 }, { ...stores[1], travelCost: 2 }];
  const result = compareListAcrossSupermarkets([rice, cheese], [], local, quotes);
  assert.equal(result.comparisons[0].supermarket.id, 'b');
  assert.equal(result.comparisons[0].tripTotal, 47);
  assert.equal(result.savings, 1.3);
  assert.equal(compareListAcrossSupermarkets([rice, cheese], [], local, quotes, { a: 5 }).savings, 0);
});

test('com cobertura parcial compara só a cesta comum sem sugerir vencedor', () => {
  const result = compareListAcrossSupermarkets([rice, cheese], [], stores, quotes.slice(0, 3));
  assert.deepEqual(result.commonProductIds, ['rice']);
  assert.deepEqual(result.comparisons.map(m => m.commonBasketTotal), [30, 32.5]);
  assert.equal(result.comparisons[1].coveragePct, 50);
  assert.equal(result.savings, null);
  const noMatch = compareListAcrossSupermarkets([rice, cheese], [], stores, [quotes[0], quotes[3]]);
  assert.equal(noMatch.savings, null);
  assert.equal(noMatch.commonProductIds.length, 0);
  assert.equal(compareListAcrossSupermarkets([rice], [], stores, [quotes[0]]).savings, null);
  assert.equal(compareListAcrossSupermarkets([rice, { customName: 'Bolo' }], [], stores, quotes).savings, null);
});

test('descarta cotações antigas ou incompatíveis e exclui produtos adiados, indisponíveis ou no carrinho', () => {
  const result = compareListAcrossSupermarkets([rice, { ...cheese, checked: true },
    { ...cheese, deferred: true }, { ...cheese, unavailable: true }], [], stores,
    [...quotes, { ...quotes[0], date: '2000-01-01', normalizedPrice: 1 }, price('a', 'rice', 2, 'L')]);
  assert.deepEqual(result.comparisons.map(m => m.tripTotal), [30, 32.5]);
  assert.deepEqual(result.commonProductIds, ['rice']);
  const stale = compareListAcrossSupermarkets([rice], [], stores, [{ ...quotes[0], date: '2000-01-01' }, quotes[1]]);
  assert.equal(stale.savings, null);
});

test('a mediana dos 90 dias só usa preços pagos ou de cupom', () => {
  const analytics = computePriceAnalytics({ id: 'rice', unit: 'kg' }, [
    quotes[0], { ...quotes[1], sourceType: 'receipt' }, { ...quotes[0], sourceType: 'observed', normalizedPrice: 1 },
    { ...quotes[1], date: '2000-01-01' },
  ], { priceCheapPct: 10, priceExpensivePct: 10 });
  assert.equal(analytics.paidCount90, 2);
  assert.equal(analytics.median90, 6.25);
});
