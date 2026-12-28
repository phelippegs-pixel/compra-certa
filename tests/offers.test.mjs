import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from '../src/db/database.ts';
import { computePriceAnalytics } from '../src/lib/calculations.ts';
import { saveChoice, undoChange } from '../src/lib/cartChoices.ts';
import { todayISO } from '../src/lib/format.ts';
import { canDefer, chooseOffers, lineCost, otherCheckedQuantity, packagePlan, priceTier, remainingNeed } from '../src/lib/offers.ts';

const offer = (quantity, price, promotion = { kind: 'regular' }) => ({ quantity, price, promotion });
const cheese = [offer(300, 10), offer(500, 12)];
const product = { id: 'cheese', name: 'Muçarela', unit: 'g', stockConfidence: 'confirmed', isFavorite: false };
const line = { listId: 'list', id: 'line', productId: product.id, quantity: 300, unit: 'g', checked: false, isPriceConfirmed: false };

test('Qual eu levo? Combina embalagens para cobrir a falta pelo menor total no caixa', () => {
  for (const [need, cost, counts, surplus] of [[300,10,[1,0],0], [500,12,[0,1],0], [600,20,[2,0],0], [700,22,[1,1],100]]) {
    const [best] = chooseOffers(need, cheese);
    assert.deepEqual(best, { counts, cost, quantity: need + surplus, surplus });
  }
  const alternatives = chooseOffers(600, cheese);
  assert.ok(alternatives.some(p => p.cost === 22 && p.surplus === 200));
  assert.ok(alternatives.some(p => p.cost === 24 && p.surplus === 400));
  assert.deepEqual(chooseOffers(0, cheese), []);
  assert.deepEqual(chooseOffers(500, []), []);
});

test('Desconta saldo e só outras linhas efetivamente pegas, com conversão de unidades', () => {
  const cart = [
    { ...line, checked: true },
    { ...line, id: 'a', quantity: 0.2, unit: 'kg', checked: true },
    { ...line, id: 'b', deferred: true, checked: true },
    { ...line, id: 'c', checked: false },
    { ...line, id: 'd', checked: true, unavailable: true },
    { ...line, id: 'e', checked: true, listId: 'other' },
  ];
  const checked = otherCheckedQuantity(line, cart);
  assert.equal(checked, 200);
  assert.equal(remainingNeed(1000, 300, checked), 500);
  assert.equal(remainingNeed(1000, 900, checked), 0);
});

test('Em empate prefere menor sobra e depois menos pacotes, inclusive com decimais', () => {
  assert.deepEqual(chooseOffers(0.6, [offer(0.3, 10), offer(0.7, 20)])[0].counts, [2, 0]);
  assert.deepEqual(chooseOffers(0.6, [offer(0.3, 10), offer(0.6, 20)])[0].counts, [0, 1]);
});

test('O clube depende da adesão. Descontos de quantidade se repetem só em conjuntos completos', () => {
  const club = member => offer(1, 10, { kind: 'club', member, memberPrice: 7 });
  const second = offer(1, 10, { kind: 'second', discount: 50 });
  const bundle = offer(1, 12, { kind: 'bundle', take: 3, pay: 2 });
  assert.equal(chooseOffers(1, [club(false)])[0].cost, 10);
  assert.equal(chooseOffers(1, [club(true)])[0].cost, 7);
  assert.equal(chooseOffers(1, [second])[0].cost, 10);
  assert.equal(chooseOffers(5, [second])[0].cost, 40);
  assert.equal(chooseOffers(4, [bundle])[0].cost, 36);
  assert.equal(chooseOffers(2, [bundle])[0].quantity, 2);
  assert.throws(() => chooseOffers(1, [offer(1, 1, { kind: 'bundle', take: 1, pay: 2 })]));
  assert.throws(() => chooseOffers(1, [offer(0, 1)]));
});

test('O menor total confere com enumeração de misturas de pacotes e promoções', () => {
  const offers = [offer(3, 8.55, { kind: 'second', discount: 35 }), offer(5, 13.01, { kind: 'bundle', take: 3, pay: 2 }), offer(8, 17.49)];
  for (let need = 1; need <= 24; need++) {
    const all = [];
    for (let a = 0; a <= 8; a++) for (let b = 0; b <= 5; b++) for (let c = 0; c <= 3; c++) {
      const plan = packagePlan(offers, [a, b, c], need);
      if (plan.surplus >= 0) all.push(plan);
    }
    const [best] = all.sort((a,b) => a.cost - b.cost || a.surplus - b.surplus);
    const [actual] = chooseOffers(need, offers);
    assert.equal(actual.cost, best.cost);
    assert.equal(actual.surplus, best.surplus);
  }
});

test('Compara R$/g e R$/kg na mesma medida e não classifica preço sem histórico pago', () => {
  const records = ['observed','paid','receipt'].map((sourceType, i) => ({
    sourceType, productId: product.id, date: todayISO(), normalizedPrice: i ? 24 : 50, normalizedUnit: 'kg',
  }));
  const config = { priceCheapPct: 10, priceExpensivePct: 10 };
  const none = computePriceAnalytics(product, records.slice(0, 1), config);
  assert.equal(priceTier(0.024, 'g', none.median90, 10, 10), 'none');
  const history = computePriceAnalytics(product, records, config);
  assert.equal(history.paidCount90, 2);
  assert.equal(priceTier(0.024, 'g', history.median90, 10, 10), 'normal');
  assert.equal(priceTier(0.019, 'g', history.median90, 10, 10), 'cheap');
  assert.equal(priceTier(0.032, 'g', history.median90, 10, 10), 'expensive');
});

test('Adiamento protege favoritos e respeita saldo, validade e ausência de preços', () => {
  const summary = { daysRemaining: 10, daysToExpiry: null };
  assert.equal(canDefer(product, summary, 7), true);
  assert.equal(canDefer({ ...product, isFavorite: true }, summary, 7), false);
  assert.equal(canDefer({ ...product, stockConfidence: 'unknown' }, summary, 7), false);
  assert.equal(canDefer(product, { ...summary, daysToExpiry: 3 }, 7), false);
  assert.equal(canDefer(product, summary, 12), false);
  assert.equal(canDefer(product, { ...summary, daysRemaining: null }, 7), false);
  assert.equal(lineCost(line), null);
  assert.equal(lineCost({ ...line, estimatedUnitPrice: 0.024 }), 7.2);
});

test('Substitui 300 g por 500 g e R$ 12, desfaz e respeita mudanças de outra pessoa', async () => {
  await db.shoppingLists.put({ id: 'list', status: 'shopping' });
  await db.shoppingListItems.put(line);
  const selection = { quantity: 500, total: 12, unit: 'g', name: 'Oferta', description: '500 g' };
  const choice = await saveChoice('list', line, product, selection, false);
  assert.equal(choice.after.quantity, 500);
  assert.equal(lineCost(choice.after), 12);
  assert.equal(choice.after.isPriceConfirmed, false);
  assert.equal(await db.shoppingListItems.count(), 1);
  await undoChange(choice);
  assert.deepEqual(await db.shoppingListItems.get(line.id), line);
  const bought = await saveChoice('list', line, product, selection, true);
  assert.equal(bought.after.checked, true);
  assert.equal(bought.after.isPriceConfirmed, true);
  assert.equal(bought.after.unitPrice, 0.024);
  await db.shoppingListItems.update(line.id, { quantity: 600 });
  await assert.rejects(undoChange(bought), /mudou/);
  assert.equal((await db.shoppingListItems.get(line.id)).quantity, 600);
  const loose = await saveChoice('list', undefined, undefined, selection, false);
  assert.equal(loose.after.quantity, 500);
  assert.equal(loose.after.unit, 'g');
  assert.equal(lineCost(loose.after), 12);
  await undoChange(loose);
  assert.equal(await db.shoppingListItems.count(), 1);
  await db.delete();
});
