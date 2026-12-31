import { normalizeText } from './format.ts';
import { convertQuantity, areUnitsCompatible } from './units.ts';
import type { Product, ParsedReceiptItem, ReceiptAlias } from '../types/domain.ts';

const measure = /(?:^|\s|\()(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/gi;

const combo = /\d\s*[x×]|[x×]\s*\d|\+|\d\s*\/\s*\d/i;

export function packageLabel(label: string) {
  const matches = [...label.matchAll(measure)];
  // Neither a multipack nor a promotional combo can be inferred reliably.
  if (matches.length !== 1 || combo.test(label)) return;
  const [token, amount, suffix] = matches[0];
  const unit = /^(kg|g)$/i.test(suffix) ? 'kg' : 'L';
  const size = Number((Number(amount.replace(',', '.')) / (/^(g|ml)$/i.test(suffix) ? 1000 : 1)).toFixed(4));
  const name = label.replace(token, ' ').replace(/\s*\)\s*$/, '').replace(/\s+/g, ' ').trim();
  if (!size || !Number.isFinite(size) || !name) return;
  return { size, unit, name } as const;
}

export function prepareContent(row: ParsedReceiptItem, products: Product[], aliases: ReceiptAlias[]) {
  if (combo.test(row.rawName)) return row;
  const pack = packageLabel(row.rawName.match(measure) ? row.rawName : row.suggestedProductName);
  if (!pack || !['un','kg','g','ml','L'].includes(row.unit)) return row;
  if (row.unit !== 'un' && !areUnitsCompatible(pack.unit, row.unit)) return row;
  if (row.unit === 'un' && !Number.isInteger(row.quantity)) return row;
  const name = packageLabel(row.suggestedProductName)?.name || row.suggestedProductName || pack.name;
  const root = normalizeText(pack.name);
  const options = products.filter(p => areUnitsCompatible(p.unit, pack.unit));
  const known = products.find(p => p.id === row.matchedProductId);
  if (known && !options.includes(known)) return row;
  const learned = new Set(aliases.filter(a => {
    const previous = packageLabel(a.rawNameExample);
    return previous?.unit === pack.unit && normalizeText(previous.name) === root;
  }).map(a => a.productId));
  const matches = options.filter(p => learned.has(p.id) ||
    normalizeText(packageLabel(p.name)?.name ?? p.name) === normalizeText(name));
  const product = known ?? (matches.length === 1 ? matches[0] : undefined);
  const unit = product?.unit ?? pack.unit;
  const perPack = convertQuantity(pack.size, pack.unit, unit);
  const quantity = Number((row.unit === 'un' ? row.quantity * perPack :
    convertQuantity(row.quantity, row.unit, unit)).toFixed(4));
  return { ...row, suggestedProductName: name, matchedProductId: product?.id ?? '',
    quantity, unit, unitPrice: quantity > 0 ? row.totalPrice / quantity : 0,
    packageContent: row.unit === 'un' ? { count: row.quantity, size: perPack, unit } : undefined };
}
