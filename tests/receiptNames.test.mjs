import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableName, conflictingSize } from '../src/lib/receiptNames.ts';

test('expande abreviações conhecidas sem trocar marca, tamanho ou sabor', () => {
  assert.equal(readableName('CR LEITE ITALAC 200G'), 'Creme de leite ITALAC 200 g');
  assert.equal(readableName('IOG MOR 1,5L'), 'Iogurte MOR 1,5 l');
  assert.equal(readableName('L PO INT 400G'), 'Leite em pó INT 400 g');
  assert.equal(readableName('XYZ 50G'), 'XYZ 50G');
  assert.equal(readableName(''), '');
});

test('separa tamanhos incompatíveis e aceita medidas equivalentes', () => {
  assert.equal(conflictingSize('CR LEITE 200G','Creme de leite 500 g'), true);
  assert.equal(conflictingSize('Suco 1,5L','Suco 1500 ml'), false);
  assert.equal(conflictingSize('Leite 1kg','Leite 1L'), true);
  assert.equal(conflictingSize('Banana kg', 'Banana'), false);
});
