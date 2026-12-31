import { normalizeText } from './format.ts';

const names: [RegExp, string][] = [
  [/^cr\.?\s+(?:de\s+)?(?:leite|lte)\b/i, 'Creme de leite'],
  [/^l\.?\s+(?:em\s+)?p[oó]\b/i, 'Leite em pó'],
  [/^iog\.?\s+/i, 'Iogurte '], [/^bisc\.?\s+/i, 'Biscoito '],
  [/^sbt\.?\s+/i, 'Sabonete '], [/^deterg\.?\s+/i, 'Detergente '],
  [/^arr\.?\s+/i, 'Arroz '], [/^feij\.?\s+/i, 'Feijão '],
  [/^leite\s+cond\.?\s+/i, 'Leite condensado '],
];

export function readableName(raw: string, suggested = '') {
  const original = raw.trim();
  if (!original) return suggested;
  let name = original;
  for (const [pattern, replacement] of names) name = name.replace(pattern, replacement);
  if (name !== original) {
    return name.replace(/(\d)\s*(kg|g|ml|l)\b/gi, (_, num, unit) => num + ' ' + unit.toLowerCase());
  }
  return suggested.trim() || original;
}

function packageSize(name: string) {
  const m = normalizeText(name).match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/);
  if (!m) return '';
  const mass = ['kg','g'].includes(m[2]);
  return Number(m[1].replace(',', '.')) * (['kg','l'].includes(m[2]) ? 1000 : 1) + (mass ? 'g' : 'ml');
}

export function conflictingSize(a: string, b: string) {
  const x = packageSize(a), y = packageSize(b);
  return Boolean(x && y && x !== y);
}
