import 'fake-indexeddb/auto';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { db, DEFAULT_SETTINGS } from '../src/db/database.ts';
import { importReceipt } from '../src/db/checkout.ts';
import { linkStock } from '../src/db/linkStock.ts';
import { prepareContent, packageLabel } from '../src/lib/content.ts';
import { generateSmartListSuggestions } from '../src/lib/calculations.ts';

const soap = { id:'soap', name:'Sabão em pó', unit:'kg', packageSize:1, minStock:1, idealStock:5,
  currentStock:0, autoReplenish:true, monitoringEnabled:true, controlMethod:'manual', stockConfidence:'confirmed' };
const old = { ...soap, id:'box', name:'Sabão em pó 2 kg', unit:'un', currentStock:1, barcode:'1234' };
const row = (rawName, quantity=1, totalPrice=10) => ({ rawName, suggestedProductName:rawName, quantity,
  totalPrice, unitPrice:totalPrice/quantity, unit:'un', confidence:'high' });
const save = (items, id='a') => importReceipt({receiptId:id, data:{supermarketName:'Loja', items, purchaseDate:'2026-12-30',
  totalAmount:items.reduce((s,i)=>s+i.totalPrice,0), warnings:[], accessKey:''}});
beforeEach(async()=>{
  await db.transaction('rw',db.tables,async()=>{
    for(const t of db.tables) await t.clear();
    await db.products.add(soap);
  });
});
after(()=>db.close());

test('uma sugestão simplificada não esconde um combo da nota', ()=>{
  const item = {...row('Sabão 2 x 1 kg'), suggestedProductName:'Sabão em pó 1 kg'};
  assert.equal(prepareContent(item,[soap],[]),item);
});

test('1 kg e 2 kg de sabão geram um saldo de 3 kg, duas referências de preço e reposição de 2 kg', async()=>{
  const items=[row('Sabão em pó 1 kg'),row('Sabão em pó 2kg',1,16)].map(r=>prepareContent(r,[soap],[]));
  await save(items);
  const products=await db.products.toArray();
  assert.equal(products.length,1);
  assert.equal(products[0].currentStock,3);
  assert.deepEqual((await db.priceRecords.toArray()).map(r=>r.normalizedPrice).sort((a,b)=>a-b),[8,10]);
  const suggestions=generateSmartListSuggestions('ideal',7,products,[],[],DEFAULT_SETTINGS);
  assert.equal(suggestions.length,1);
  assert.equal(suggestions[0].suggestedQty,2);
  assert.equal((await db.purchases.toArray())[0].totalAmount,26);
});

test('novos tamanhos do mesmo produto mantêm o cadastro, sem multiplicar peso já informado',async()=>{
  await save([prepareContent(row('Café Azul 500g',2),[],[])]);
  const products=await db.products.toArray();
  const item=prepareContent({...row('Café Azul 1 kg'),quantity:1.5,unit:'kg'},products,await db.receiptAliases.toArray());
  await save([item],'b');
  assert.equal(await db.products.count(),2);
  assert.equal((await db.products.get(item.matchedProductId)).currentStock,2.5);
  assert.equal(prepareContent(row('Suco 500ml',3),[],[]).quantity,1.5);
  assert.equal(packageLabel('Sabão 2 x 1 kg'),undefined);
  assert.equal(packageLabel('Sabão 1 kg + 250 g'),undefined);
  assert.equal(prepareContent(row('Sabão líquido 2 L'),[soap],[]).matchedProductId,'');
});

test('unificação explícita converte a lista, o histórico e os preços sem duplicar o gasto', async()=>{
  await db.products.update(soap.id,{currentStock:1});
  await db.products.add({...old,currentStock:0});
  await save([{...row(old.name,1,18),matchedProductId:old.id}]);
  await db.shoppingListItems.add({id:'l',productId:old.id,quantity:2,unit:'un',unitPrice:18});
  const target=await db.products.get(soap.id), source=await db.products.get(old.id);
  await linkStock(target,source,2);
  const result=await db.products.get(soap.id);
  assert.equal(result.currentStock,3);
  assert.equal(result.idealStock,5);
  assert.equal((await db.products.get(old.id)).mergedIntoId,soap.id);
  assert.equal((await db.shoppingListItems.get('l')).quantity,4);
  assert.equal((await db.shoppingListItems.get('l')).unitPrice,9);
  assert.equal((await db.receiptAliases.toArray())[0].productId,soap.id);
  assert.equal((await db.priceRecords.toArray())[0].normalizedPrice,9);
  assert.equal((await db.purchaseItems.toArray())[0].quantity,2);
  assert.equal((await db.purchases.toArray())[0].totalAmount,18);
  await assert.rejects(linkStock(target,source,2));
  assert.equal((await db.products.get(soap.id)).currentStock,3);
});

test('não unifica litros com quilos nem grava sobre saldo alterado em outro aparelho',async()=>{
  await db.products.add(old);
  await assert.rejects(linkStock(soap,{...old,name:'Sabão líquido 2 L'},2));
  await db.products.update(old.id,{currentStock:2});
  await assert.rejects(linkStock(soap,old,2));
  assert.equal((await db.products.get(soap.id)).currentStock,0);
  assert.equal(await db.stockMovements.count(),0);
});
