import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { householdRouter, directoryStore } from '../server/households.ts';
import { sharedTables, mergeHousehold } from '../src/lib/household.ts';

function home() {
  const data = Object.fromEntries(sharedTables.map(table => [table, []]));
  data.settings = [{ id: 'main', greetingName: 'Casa de teste' }];
  data.monthlyBudgets = [{ monthKey: '2026-12', amount: 500 }];
  data.products = [{ id: 'leite', name: 'Leite', currentStock: 0, unit: 'L' }];
  data.shoppingLists = [{ id: 'lista', name: 'Semana' }];
  data.shoppingListItems = [
    { id: 'a', listId: 'lista', productId: 'leite', quantity: 1, unit: 'L', checked: false },
    { id: 'b', listId: 'lista', customName: 'Pão', quantity: 2, unit: 'un', checked: false },
  ];
  return data;
}

test('confirmar dois cupons na mesma compra existente não duplica itens nem preços', () => {
  const base = home();
  base.purchases = [{ id: 'compra', listId: 'lista', totalAmount: 12 }];
  const local = structuredClone(base), remote = structuredClone(base);
  local.purchases[0].receiptId = 'foto1';
  remote.purchases[0].receiptId = 'foto2';
  local.purchaseItems = [{ id: 'local', purchaseId: 'compra' }];
  remote.purchaseItems = [{ id: 'outro', purchaseId: 'compra' }];
  assert.equal(mergeHousehold(base, local, remote).whole, true);
  assert.deepEqual(mergeHousehold(base, local, remote, 'remote').data.purchaseItems, remote.purchaseItems);
});

test('duas reposições do mesmo produto sem rede não duplicam a linha da lista', () => {
  const base = home();
  base.shoppingListItems = [];
  const a = home(), b = home();
  a.shoppingListItems.pop();
  b.shoppingListItems.pop();
  b.shoppingListItems[0].id = 'em-outro-celular';
  const together = mergeHousehold(base, a, b);
  assert.equal(together.data.shoppingListItems.length, 1);
  assert.equal(together.conflicts.length, 0);
  b.shoppingListItems[0].quantity = 3;
  assert.equal(mergeHousehold(base, a, b).conflicts.length, 1);
  assert.deepEqual(mergeHousehold(base, a, b, 'local').data.shoppingListItems, a.shoppingListItems);
  assert.deepEqual(mergeHousehold(base, a, b, 'remote').data.shoppingListItems, b.shoppingListItems);
});

async function serve(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cc-household-test-'));
  const app = express();
  app.use('/api/household', householdRouter(directoryStore(dir)));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const file of await readdir(dir)) await unlink(join(dir, file));
    await rmdir(dir);
  });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/household';
  return async (method, code, revision, data) => {
    const response = await fetch(url, {
      method,
      headers: {
        ...(code && { Authorization: 'Bearer ' + code }),
        ...(revision && { 'X-House-Revision': String(revision) }),
        ...(data && { 'Content-Type': 'application/json' }),
      },
      body: data ? JSON.stringify({ revision, data }) : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : await response.text();
    return { status: response.status, body };
  };
}

test('dois aparelhos compartilham a casa, rejeitam revisão antiga e reenviam as alterações conciliadas', async t => {
  const send = await serve(t);
  const original = home();
  const created = await send('POST', null, 0, original);
  assert.equal(created.status, 201);
  const { code, revision } = created.body;
  assert.equal(revision, 1);
  const a = structuredClone(original);
  const b = (await send('GET', code)).body;
  assert.deepEqual(b, { revision, data: original });
  assert.equal((await send('GET', code, revision)).status, 204);

  a.shoppingListItems[0].checked = true;
  b.data.shoppingListItems[1].quantity = 4;
  assert.deepEqual(await send('PUT', code, revision, a), { status: 200, body: { revision: 2 } });
  assert.equal((await send('PUT', code, b.revision, b.data)).status, 409);
  const remote = (await send('GET', code, b.revision)).body;
  assert.deepEqual(remote, { revision: 2, data: a });

  const merged = mergeHousehold(original, b.data, remote.data);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.data.shoppingListItems[0].checked, true);
  assert.equal(merged.data.shoppingListItems[1].quantity, 4);
  assert.equal((await send('PUT', code, remote.revision, merged.data)).status, 200);
  assert.deepEqual((await send('GET', code, 2)).body, { revision: 3, data: merged.data });
});

test('sem código da casa, leitura e gravação falham e o conteúdo permanece intacto', async t => {
  const send = await serve(t);
  const original = home();
  const { code } = (await send('POST', null, 0, original)).body;
  const edit = home();
  edit.shoppingListItems = [];
  assert.equal((await send('GET')).status, 401);
  assert.equal((await send('PUT', undefined, 1, edit)).status, 401);
  assert.equal((await send('PUT', code, 1, { ...edit, settings: [] })).status, 400);
  assert.deepEqual((await send('GET', code)).body, { revision: 1, data: original });
});

test('alterações em campos distintos do mesmo item podem coexistir', () => {
  const local = home(), remote = home();
  local.shoppingListItems[0].checked = true;
  remote.shoppingListItems[0].assignedMemberId = 'pessoa';
  const result = mergeHousehold(home(), local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.data.shoppingListItems[0], { ...local.shoppingListItems[0], assignedMemberId: 'pessoa' });
});

test('pegar, adiar e marcar em falta são decisões incompatíveis para o mesmo item', () => {
  for (const [left, right] of [['checked', 'unavailable'], ['unavailable', 'deferred'], ['deferred', 'checked']]) {
    const a = home(), b = home();
    a.shoppingListItems[0][left] = true;
    b.shoppingListItems[0][right] = true;
    b.shoppingListItems[0].assignedMemberId = 'pessoa';
    const result = mergeHousehold(home(), a, b);
    assert.equal(result.conflicts.length, 1);
    assert.match(result.conflicts[0], /Leite.*aqui.*na casa/);
    for (const choice of ['local', 'remote']) {
      const item = mergeHousehold(home(), a, b, choice).data.shoppingListItems[0];
      assert.equal(Boolean(item[left]), choice === 'local');
      assert.equal(Boolean(item[right]), choice === 'remote');
      assert.equal(item.assignedMemberId, 'pessoa');
    }
  }
});

test('a abertura de um mês nos dois celulares só pede escolha para valores diferentes', () => {
  const a = home(), b = home();
  a.monthlyBudgets.push({ monthKey: '2027-01', amount: 400, updatedAt: '2027-01-01T10:00:01Z' });
  b.monthlyBudgets.push({ monthKey: '2027-01', amount: 400, updatedAt: '2027-01-01T10:00:05Z' });
  const result = mergeHousehold(home(), a, b);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.data.monthlyBudgets, b.monthlyBudgets);
  b.monthlyBudgets[1].amount = 600;
  assert.equal(mergeHousehold(home(), a, b).conflicts.length, 1);
});

test('remoções são propagadas, mas excluir e editar o mesmo item requer escolha', () => {
  const local = home(), remote = home();
  local.shoppingListItems.shift();
  remote.shoppingListItems[1].checked = true;
  const result = mergeHousehold(home(), local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.data.shoppingListItems, [remote.shoppingListItems[1]]);
  remote.shoppingListItems[0].quantity = 5;
  const pending = mergeHousehold(home(), local, remote);
  assert.equal(pending.conflicts.length, 1);
  assert.deepEqual(mergeHousehold(home(), local, remote, 'local').data.shoppingListItems, [remote.shoppingListItems[1]]);
  assert.deepEqual(mergeHousehold(home(), local, remote, 'remote').data.shoppingListItems, remote.shoppingListItems);
});

test('quantidades diferentes do mesmo produto exigem resolução e preservam mudanças independentes', () => {
  const local = home(), remote = home();
  local.shoppingListItems[0].quantity = 4;
  remote.shoppingListItems[0].quantity = 6;
  local.monthlyBudgets[0].amount = 600;
  remote.shoppingListItems[1].checked = true;
  const result = mergeHousehold(home(), local, remote);
  assert.equal(result.whole, false);
  assert.equal(result.conflicts.length, 1);
  assert.match(result.conflicts[0], /Leite/);
  for (const choice of ['local', 'remote']) {
    const { data } = mergeHousehold(home(), local, remote, choice);
    assert.equal(data.shoppingListItems[0].quantity, choice === 'local' ? 4 : 6);
    assert.equal(data.monthlyBudgets[0].amount, 600);
    assert.equal(data.shoppingListItems[1].checked, true);
  }
});

test('fechar o mesmo carrinho em dois aparelhos nunca soma duas compras', () => {
  function checkedOut(id) {
    const snapshot = home();
    snapshot.shoppingListItems = [];
    snapshot.purchases = [{ id, listId: 'lista', purchaseDate: '2026-12-01', totalAmount: 12 }];
    snapshot.purchaseItems = [{ id: id + '-item', purchaseId: id, productId: 'leite', quantity: 1 }];
    snapshot.priceRecords = [{ id: id + '-price', purchaseId: id, productId: 'leite', pricePaid: 12 }];
    return snapshot;
  }
  const a = checkedOut('a'), b = checkedOut('b');
  const collision = mergeHousehold(home(), a, b);
  assert.equal(collision.whole, true);
  assert.ok(collision.conflicts.length);
  assert.deepEqual(mergeHousehold(home(), a, b, 'local').data, a);
  assert.deepEqual(mergeHousehold(home(), a, b, 'remote').data, b);
  // The same fiscal receipt can also be imported from two independent lists.
  a.purchases[0].accessKey = b.purchases[0].accessKey = '2'.repeat(44);
  b.purchases[0].listId = 'outra';
  assert.equal(mergeHousehold(home(), a, b).whole, true);
});

test('duas baixas offline no mesmo produto mantêm a movimentação e o saldo da versão escolhida', () => {
  const base = home();
  base.products[0].currentStock = 5;
  const a = structuredClone(base), b = structuredClone(base);
  a.stockMovements = [{ id: 'a', productId: 'leite', quantityDelta: -1 }];
  b.stockMovements = [{ id: 'b', productId: 'leite', quantityDelta: -2 }];
  a.products[0].currentStock = 4;
  b.products[0].currentStock = 3;
  const result = mergeHousehold(base, a, b);
  assert.equal(result.whole, true);
  assert.ok(result.conflicts.length);
  assert.deepEqual(mergeHousehold(base, a, b, 'remote').data, b);
});
