import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { advice, brandHistory, reviewsFor } from '../src/lib/brands.ts';
import { db, finalizeShoppingSession } from '../src/db/database.ts';

const product = {id:'milk', name:'Leite', currentStock:0, brand:'Nova', unit:'L', categoryId:'food',
  brandReviews:[{memberId:'a',brand:'Antiga',rating:'bad'}]};

test('estoque zerado mantém avaliações sem afetar outros produtos', () => {
  const other = {id:'cream',brand:'Antiga'};
  assert.equal(reviewsFor(product,[product,other]).length,1);
  assert.deepEqual(reviewsFor(other,[product,other]),[]);
});

test('histórico preserva a marca antiga, sem duplicar a compra nem inferir marca ausente', () => {
  const data = brandHistory(product,[{productId:'milk',purchaseId:'1'},{productId:'milk',purchaseId:'2'}],[],
    [{productId:'milk',purchaseId:'1',brand:' ANTIGA ',normalizedPrice:5}]);
  assert.equal(data.rows.find(r=>r.brand==='Antiga').orders.size,1);
  assert.equal(data.rows.find(r=>r.brand==='Nova').orders.size,0);
  assert.equal(data.missing[0].purchaseId,'2');
});

test('limite da favorita considera apenas alternativas aprovadas', () => {
  const rows = advice([...product.brandReviews,{brand:'B',rating:'good'},{brand:'C',rating:'favorite',premium:15}],
    [{name:'antiga',price:17},{name:'b',price:32},{name:'C',price:36}]);
  assert.equal(rows[2].limit,36.8);
});

test('fechar carrinho preserva a marca escolhida no item e no preço', async () => {
  await db.products.put(product);
  await db.shoppingListItems.put({id:'i',listId:'l',productId:'milk',brand:'Outra',checked:true,
    quantity:2,unit:'L',unitPrice:5,isPriceConfirmed:true,categoryId:'food'});
  await finalizeShoppingSession({listId:'l',supermarketName:'Teste',keepUnavailableInList:false});
  assert.equal((await db.purchaseItems.toArray())[0].brand,'Outra');
  assert.equal((await db.priceRecords.toArray())[0].brand,'Outra');
  await db.delete();
});
