import type { Product, ShoppingListItem, UnitCode } from '../types/domain.ts';
import type { ProductStockSummary } from './calculations.ts';
import { convertQuantity, normalizeUnitPrice } from './units.ts';

export type Promotion =
  | { kind: 'regular' }
  | { kind: 'club'; member: boolean; memberPrice: number }
  | { kind: 'second'; discount: number }
  | { kind: 'bundle'; take: number; pay: number };

export interface Offer {
  quantity: number; // Content of one package converted to the item's stock unit.
  price: number;    // Label price for the entire package.
  promotion: Promotion;
}

export interface Plan {
  counts: number[];
  quantity: number;
  cost: number;
  surplus: number;
}

export const cents = (price: number) => Math.round((price + Number.EPSILON) * 100);
const precise = (value: number) => Number(value.toFixed(8));

export function offerTerms({ quantity, price, promotion: p }: Offer) {
  const priceCents = cents(price);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(priceCents) || priceCents <= 0) {
    throw new Error('Informe o conteúdo e o preço de etiqueta de cada opção.');
  }
  if (p.kind === 'club' && p.member) {
    const club = cents(p.memberPrice);
    if (!Number.isSafeInteger(club) || club <= 0) throw new Error('Informe o preço do clube.');
    return { single: club, count: 1, group: club };
  }
  if (p.kind === 'bundle') {
    if (!Number.isInteger(p.take) || !Number.isInteger(p.pay) || p.take > 100 || p.pay <= 0 || p.pay >= p.take) {
      throw new Error('Em “leve e pague”, indique quantidades inteiras. Leve até 100 e pague menos do que leva.');
    }
    return { single: priceCents, count: p.take, group: p.pay * priceCents };
  }
  if (p.kind === 'second') {
    if (!(p.discount > 0 && p.discount <= 100)) throw new Error('O desconto da 2ª unidade deve ser de 1 a 100%.');
    return { single: priceCents, count: 2, group: priceCents + Math.round(priceCents * (100 - p.discount) / 100) };
  }
  return { single: priceCents, count: 1, group: priceCents };
}

export function packagePlan(offers: Offer[], counts: number[], need: number): Plan {
  let totalCents = 0;
  let quantity = 0;
  offers.forEach((offer, i) => {
    const n = counts[i];
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Use pacotes inteiros.');
    const { single, count, group } = offerTerms(offer);
    totalCents += Math.floor(n / count) * group + (n % count) * single;
    quantity += n * offer.quantity;
  });
  return { counts, quantity: precise(quantity), cost: totalCents / 100, surplus: precise(quantity - need) };
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Each offer can be bought at the regular price or in full promotion groups.
// Both are repeatable. Keeping the cheapest way to reach each exact amount
// below the target is sufficient, since adding any group has a positive cost.
export function chooseOffers(need: number, offers: Offer[]): Plan[] {
  if (need <= 0 || !offers.length) return [];
  if (!Number.isFinite(need)) throw new Error('Confira a quantidade necessária.');
  const scale = 1e8;
  const sizes = offers.map(o => Math.round(o.quantity * scale));
  if (sizes.some(s => s <= 0 || !Number.isSafeInteger(s))) throw new Error('Confira os tamanhos das embalagens.');
  const step = sizes.reduce(gcd);
  const target = Math.ceil(Math.round(need * scale) / step);
  const groups = offers.flatMap((offer, index) => {
    const { single, count, group } = offerTerms(offer);
    const amount = sizes[index] / step;
    const choices = [{ index, count: 1, amount, cost: single }];
    if (count > 1) choices.push({ index, count, amount: amount * count, cost: group });
    return choices;
  });
  if (target > 30000) throw new Error('Muitas combinações. Confira unidades e casas decimais dos tamanhos.');

  type State = { counts: number[]; price: number; packs: number };
  const states: State[] = [{ counts: offers.map(() => 0), price: 0, packs: 0 }];
  const choices: Plan[] = [];
  const rank = (a: Plan, b: Plan) => a.cost - b.cost || a.surplus - b.surplus ||
    a.counts.reduce((sum, n, i) => sum + n - b.counts[i], 0);
  function addChoice(counts: number[]) {
    if (choices.some(c => c.counts.every((n, i) => counts[i] === n))) return;
    choices.push(packagePlan(offers, counts, need));
    choices.sort(rank);
    if (choices.length > 4) choices.pop();
  }
  for (let amount = 0; amount < target; amount++) {
    const current = states[amount];
    if (!current) continue;
    for (const group of groups) {
      const next = amount + group.amount;
      const previous = states[next];
      const price = current.price + group.cost;
      const packs = current.packs + group.count;
      if (previous && (price > previous.price || (price === previous.price && packs >= previous.packs))) continue;
      const counts = current.counts.slice();
      counts[group.index] += group.count;
      if (next >= target) addChoice(counts);
      else states[next] = { counts, price, packs };
    }
  }
  // A preferred brand or a smaller surplus may be worth the extra cost.
  offers.forEach((_, index) => {
    const single = offers.map((_, i) => i === index ? Math.ceil(target / (sizes[i] / step)) : 0);
    if (!choices.some(c => c.counts.every((n, i) => n === single[i]))) choices.push(packagePlan(offers, single, need));
  });
  return choices.sort(rank);
}

export function remainingNeed(target: number, home: number, inCart: number) {
  return Math.max(0, precise(target - home - inCart));
}

export function otherCheckedQuantity(line: ShoppingListItem, items: ShoppingListItem[]) {
  if (!line.productId) return 0;
  return items.filter(i => i.listId === line.listId && i.id !== line.id && i.productId === line.productId
    && i.checked && !i.unavailable && !i.deferred)
    .reduce((sum, i) => sum + convertQuantity(i.quantity, i.unit, line.unit), 0);
}

export function priceTier(unitPrice: number, unit: UnitCode, median: number | null, cheapPct: number, expensivePct: number) {
  if (median == null || unitPrice <= 0) return 'none';
  const { pricePerRefUnit } = normalizeUnitPrice(unitPrice, 1, 1, unit);
  if (pricePerRefUnit <= median * (1 - cheapPct / 100)) return 'cheap';
  if (pricePerRefUnit >= median * (1 + expensivePct / 100)) return 'expensive';
  return 'normal';
}

export function canDefer(product: Product, summary: ProductStockSummary, days: number) {
  return days > 0 && !product.isFavorite && product.stockConfidence !== 'unknown' &&
    summary.daysRemaining !== null && summary.daysRemaining >= days &&
    (summary.daysToExpiry === null || summary.daysToExpiry >= days);
}

export function lineCost(item: ShoppingListItem) {
  const price = item.isPriceConfirmed ? item.unitPrice : item.estimatedUnitPrice;
  return price && price > 0 ? cents(price * item.quantity) / 100 : null;
}
