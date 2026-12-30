import type { Product, Purchase, PurchaseItem, PriceRecord, BrandReview } from '../types/domain.ts';
import { normalizeText as key } from './format.ts';

export function reviewsFor(product: Product, products: Product[]) {
  const group = key(product.groupKey || '');
  return products.filter(p => p.id === product.id || (group && key(p.groupKey || '') === group && !!p.isDemo === !!product.isDemo))
    .flatMap(p => (p.brandReviews ?? []).map(r => ({ ...r, owner: p.id })));
}

export function brandHistory(product: Product, items: PurchaseItem[], orders: Purchase[], prices: PriceRecord[]) {
  const dates = new Map(orders.map(p => [p.id, p.purchaseDate]));
  const records = prices.filter(p => p.productId === product.id && p.purchaseId);
  const rows = new Map<string, { brand: string; orders: Set<string>; last?: PriceRecord }>();
  function row(brand: string) {
    const id = key(brand);
    if (!rows.has(id)) rows.set(id, { brand: brand.trim(), orders: new Set() });
    return rows.get(id)!;
  }
  if (product.brand?.trim()) row(product.brand);
  for (const r of product.brandReviews ?? []) row(r.brand);
  for (const p of records) {
    if (!p.brand?.trim()) continue;
    const entry = row(p.brand);
    entry.orders.add(p.purchaseId!);
    if (!entry.last || entry.last.date < p.date) entry.last = p;
  }
  const missing = items.filter(i => {
    if (i.productId !== product.id) return false;
    if (i.brand?.trim()) {
      row(i.brand).orders.add(i.purchaseId);
      return false;
    }
    return !records.some(p => p.purchaseId === i.purchaseId && p.brand?.trim());
  }).map(i => ({ ...i, date: dates.get(i.purchaseId) }));
  return { rows: [...rows.values()], missing };
}

export function advice(reviews: BrandReview[], offers: {name:string; price:number}[]) {
  const match = (name: string) => reviews.find(r => key(r.brand) === key(name));
  const approved = offers.filter(o => match(o.name)?.rating === 'good').sort((a,b) => a.price-b.price)[0];
  return offers.flatMap(o => {
    const review = match(o.name);
    if (!review) return [];
    const limit = review.rating === 'favorite' && approved ? approved.price * (100 + review.premium) / 100 : undefined;
    return [{ ...o, review, limit }];
  });
}
