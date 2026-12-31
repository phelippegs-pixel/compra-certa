import 'fake-indexeddb/auto';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../src/db/database.ts';
import { importReceipt } from '../src/db/checkout.ts';
import { fiscalLink, readCopiedNote, readFiscalCode } from '../src/lib/nfce.ts';
import { consultDF, parseDF, VerificationRequired } from '../server/nfce.ts';

const key = '53260100000000000000650010000000011000000000';
const link = 'http://www.fazenda.df.gov.br/nfce/qrcode?p=' + key + '|3|1';
const html = '<div id="u20">Mercado Teste</div><table>' +
  '<tr><th>Descrição do produto</th><th>Quantidade</th><th>Unidade</th><th>Valor unitário</th><th>Vl. Total</th></tr>' +
  '<tr><td>Queijo (Cód: 1)</td><td>0,500</td><td>KG</td><td>24,00</td><td>12,00</td></tr>' +
  '<tr><td>Suco</td><td>2.000</td><td>UN</td><td>5,90</td><td>11,80</td></tr>' +
  '<tr><td>Qtd. total de itens:</td><td>2</td></tr><tr><td>Valor a pagar R$:</td><td>23,80</td></tr></table>' +
  '<div>Emissão: 12/01/2026</div><div>Chave de acesso: ' + key.match(/.{4}/g).join(' ') + '</div>';

after(() => db.close());

test('CAPTCHA interrompe a consulta automática e usa link HTTPS do DF para verificação pessoal', async () => {
  let calls = 0;
  await assert.rejects(consultDF(link, async () => {
    calls++;
    return new Response(null, {status:302,headers:{Location:'/DecVisualizador/Nfce/Captcha'}});
  }), VerificationRequired);
  assert.equal(calls, 1);
  const target = new URL(fiscalLink(link));
  assert.equal(target.origin, 'https://www.fazenda.df.gov.br');
  assert.equal(target.searchParams.get('p'), key + '|3|1');
  assert.equal(fiscalLink('https://example.org/?p=' + key + '|3|1'), '');
});

const copied = [
  'Loja de teste', 'CNPJ: 00.000.000/0000-00',
  'Queijo (Cód: 1)', 'Qtde.: 0,500 UN: KG Vl. Unit.: 24,00', 'Vl. Total 12,00',
  'Suco', '(Código: 2)', 'Qtd.: 2 UN: UN Vl. Unit.: 5,90 Vl. Total 11,80',
  'Qtd. total de itens: 2', 'Valor a pagar R$: 22,80', 'Emissão: 12/01/2026',
  'Chave de acesso:', key.match(/.{4}/g).join(' '),
].join('\n');

test('texto completo da nota após verificação preserva a chave, as quantidades e o total com desconto', () => {
  const data = readCopiedNote(copied, key);
  assert.equal(data.accessKey, key);
  assert.equal(data.totalAmount, 22.80);
  assert.equal(data.supermarketName, 'Loja de teste');
  assert.deepEqual(data.items.map(r => [r.rawName, r.quantity, r.unit]), [['Queijo',0.5,'kg'],['Suco',2,'un']]);
  assert.throws(() => readCopiedNote(copied, '1'.repeat(44)), /diferente/);
  assert.throws(() => readCopiedNote(copied.replace('itens: 2','itens: 4')));
  assert.throws(() => readCopiedNote(copied.replace('Suco','')));
  assert.throws(() => readCopiedNote(copied.split('Chave de acesso')[0]));
});

test('DF aceita QR 2 e 3 e separa chave digitada da consulta', () => {
  assert.equal(readFiscalCode(link).key, key);
  assert.equal(readFiscalCode(link.replace('|3|1','%7C2%7C1%7C1%7C123ABC')).key, key);
  assert.equal(readFiscalCode(key).payload, '');
  assert.equal(readFiscalCode(link.replace('|3|1','|3|2')), null);
  assert.equal(readFiscalCode(link.replace('df.gov.br','df.gov.br.example')), null);
  assert.equal(readFiscalCode('7891234567890'), null);
});

test('consulta só o visualizador do DF e nunca segue redirecionamento externo', async () => {
  let calls = 0;
  await assert.rejects(consultDF(link, async (url, options) => {
    calls++;
    assert.equal(url.origin, 'https://ww1.receita.fazenda.df.gov.br');
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://example.org/');
  }));
  assert.equal(calls, 1);
});

test('rejeita página de desafio, nota cancelada, chave diferente e leitura parcial', () => {
  for (const invalid of ['Verifique o captcha', html + ' Cancelada', html.replace('5326','5325'),
    html.replace('itens:</td><td>2','itens:</td><td>3'), html.replace('0,500','')]) {
    assert.throws(() => parseDF(invalid, key));
  }
});

test('layout compacto da NFC-e preserva os nomes e as quantidades', () => {
  const row = '<tr><td><span class="txtTit">Leite</span><span class="Rqtd">Qtde.: 2</span>' +
    '<span class="RUN">UN: L</span><span class="RvlUnit">Vl. Unit.: 5,90</span></td>' +
    '<td><span class="valor">11,80</span></td></tr>';
  const data = parseDF(html.replace(/<table>.*?Qtd\./,'<table>' + row + row + '<tr><td>Qtd.'), key);
  assert.equal(data.items[0].unit, 'L');
  assert.equal(data.items[0].quantity, 2);
});

test('reconhece rótulos sem classes, sem confundir o total do item com o da compra', () => {
  const row = '<tr><td>Suco (Cód: 2) Qtde.: 2 UN: UN Vl. Unit.: 5,90</td><td>Vl. Total 11,80</td></tr>';
  const note = html.replace(/<table>.*?Qtd\./,'<table>' + row + row + '<tr><td>Qtd.');
  const data = parseDF(note, key);
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].rawName, 'Suco');
  assert.equal(data.totalAmount, 23.8);
  assert.throws(() => parseDF(note.replace('12/01/2026', '12/02/2026'), key));
});

test('QR do DF carrega a cesta completa e só altera o estoque após confirmar, uma vez', async () => {
  const data = await consultDF(link, async () => new Response(html, {headers:{'Content-Type':'text/html'}}));
  assert.equal(data.purchaseDate, '2026-01-12');
  assert.equal(data.supermarketName, 'Mercado Teste');
  assert.deepEqual(data.items.map(r => [r.rawName,r.quantity,r.unit,r.totalPrice]),
    [['Queijo',0.5,'kg',12],['Suco',2,'un',11.8]]);
  assert.equal(await db.purchases.count(), 0);
  const purchase = await importReceipt({data, receiptId:'qr'});
  assert.equal(purchase.totalAmount, 23.8);
  await assert.rejects(importReceipt({data, receiptId:'again'}), /já foi importado/);
  assert.equal(await db.purchases.count(), 1);
  assert.equal(await db.purchaseItems.count(), 2);
  assert.equal((await db.products.toArray()).find(p => p.name === 'Queijo').currentStock, 0.5);
});
