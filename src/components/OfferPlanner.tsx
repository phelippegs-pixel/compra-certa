import { BrandAdvice } from './Brands.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { Product, ShoppingListItem, UnitCode } from '../types/domain.ts';
import type { PriceAnalytics, ProductStockSummary } from '../lib/calculations.ts';
import { formatBRL, formatDateBR, formatNumberBR, formatPercentBR, formatUnitPriceBRL, parseNumberBR } from '../lib/format.ts';
import { comparePrices, convertQuantity, getUnitFamily, normalizeUnitPrice, REFERENCE_UNITS_BY_FAMILY, UNIT_LIST, type ReferenceUnit } from '../lib/units.ts';
import { chooseOffers, offerTerms, packagePlan, remainingNeed, type Offer, type Plan, type Promotion } from '../lib/offers.ts';
import { readDraft, writeDraft } from '../lib/marketDraft.ts';

type Row = {
  name: string;
  size: string;
  unit: UnitCode;
  packs: string;
  price: string;
  kind: Promotion['kind'];
  discount: string;
  member: boolean;
  club: string;
  take: string;
  pay: string;
};

type Draft = { rows: Row[]; home: string | null; need: string | null; days: string; multi: boolean };

export type Selection = {
  brand?: string;
  quantity: number;
  unit: UnitCode;
  total: number;
  name: string;
  description: string;
};

const input = 'block mt-1 w-full min-w-0 min-h-11 px-2.5 bg-white dark:bg-slate-950 text-base text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500';
const hint = 'text-xs leading-relaxed text-slate-600 dark:text-slate-300';
const action = 'min-h-10 inline-flex items-center justify-center gap-1 font-semibold text-xs text-emerald-800 dark:text-emerald-300 cursor-pointer';
const raw = (n: number) => String(Number(n.toFixed(6))).replace('.', ',');
const amount = (n: number, unit: UnitCode) => formatNumberBR(n, 6) + ' ' + unit;
const alphabet = 'ABCDEF';

function row(unit: UnitCode, size = '', price = '', name = '', packs = '1'): Row {
  return { name, size, unit, price, packs, kind: 'regular', discount: '50', member: false, club: '', take: '3', pay: '2' };
}

const presets = [
  { name: 'Muçarela', rows: [row('g', '300', '10,00', 'Muçarela 300 g'), row('g', '500', '12,00', 'Muçarela 500 g')] },
  { name: 'Papel higiênico', rows: [row('m', '30', '19,90', '12 rolos de 30 m', '12'), row('m', '20', '18,90', '16 rolos de 20 m', '16')] },
  { name: 'Fraldas', rows: [row('un', '48', '59,90', 'Fraldas 48 un'), row('un', '72', '84,90', 'Fraldas 72 un')] },
  { name: 'Refrigerante', rows: [row('L', '2', '54,00', 'Refrigerante 6 × 2 L', '6'), row('L', '2,5', '42,00', 'Refrigerante 4 × 2,5 L', '4')] },
];

function parseOffer(r: Row, unit: UnitCode): Offer {
  const packs = parseNumberBR(r.packs);
  if (!Number.isInteger(packs) || packs <= 0) throw new Error('Informe quantos itens inteiros há no fardo.');
  const quantity = convertQuantity(packs * parseNumberBR(r.size), r.unit, unit);
  const promotion: Promotion = r.kind === 'club' ? { kind: 'club', member: r.member, memberPrice: parseNumberBR(r.club) }
    : r.kind === 'second' ? { kind: 'second', discount: parseNumberBR(r.discount) }
    : r.kind === 'bundle' ? { kind: 'bundle', take: parseNumberBR(r.take), pay: parseNumberBR(r.pay) }
    : { kind: 'regular' };
  return { quantity, price: parseNumberBR(r.price), promotion };
}

function Decimal({ label, value, change, placeholder, integer }: {
  label: string; value: string; change: (v: string) => void; placeholder?: string; integer?: boolean;
}) {
  return <label className="block min-w-0 text-xs font-medium">
    {label}
    <input inputMode={integer ? 'numeric' : 'decimal'} value={value} placeholder={placeholder}
      className={input} onChange={e => change(e.target.value)} onFocus={e => e.target.select()} />
  </label>;
}

function initialDraft(product: Product | undefined, item: ShoppingListItem | undefined, days: number): Draft {
  const unit = product?.unit ?? item?.unit ?? 'g';
  const packs = product?.unitsPerPackage || 1;
  const size = product?.packageSize || item?.quantity;
  const linePrice = item?.isPriceConfirmed ? item.unitPrice : undefined;
  const price = linePrice && size ? raw(linePrice * size * packs) : '';
  return {
    rows: [row(unit, size ? raw(size) : '', price, item?.brand ?? product?.brand ?? '', String(packs)), row(unit)],
    home: null, need: null, days: String(days), multi: packs > 1,
  };
}

export function OfferPlanner({
  product, item, summary, analytics, checkedElsewhere = 0, initialDays = 7,
  draftKey, onApply, onDaysChange, onNewComparison, inMarket = false,
}: {
  product?: Product;
  item?: ShoppingListItem;
  summary?: ProductStockSummary;
  analytics?: PriceAnalytics;
  checkedElsewhere?: number;
  initialDays?: number;
  draftKey: string;
  onApply: (selection: Selection) => Promise<void>;
  onDaysChange?: (days: number) => void;
  onNewComparison?: () => void;
  inMarket?: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    const initial = initialDraft(product, item, initialDays);
    const saved = readDraft<Draft>(draftKey, initial);
    return Array.isArray(saved.rows) && saved.rows.length >= 2 && saved.rows.length <= 6
      ? { ...saved, days: inMarket ? String(initialDays) : saved.days } : initial;
  });
  const [reference, setReference] = useState<ReferenceUnit>();
  const [error, setError] = useState('');
  const [storageBlocked, setStorageBlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const { rows, days, multi } = draft;
  const free = !product && !inMarket;
  const unit = free ? rows[0].unit : product?.unit ?? item?.unit ?? rows[0].unit;
  const qty = (n: number) => amount(n, unit);
  const refs = REFERENCE_UNITS_BY_FAMILY[getUnitFamily(unit)];
  const ref = reference && refs.includes(reference) ? reference : refs[0];

  useEffect(() => {
    setStorageBlocked(!writeDraft(draftKey, draft));
  }, [draft, draftKey]);

  const update = (patch: Partial<Draft>) => {
    setDraft(prev => ({ ...prev, ...patch }));
    setError('');
  };
  const change = (index: number, patch: Partial<Row>) => {
    const next = rows.map((r, i) => index === i ? { ...r, ...patch } : r);
    if (free && index === 0 && patch.unit && rows[0].unit !== patch.unit) {
      next.forEach((r, i) => { if (i && !r.size && !r.price) next[i] = { ...r, unit: patch.unit! }; });
      update({ rows: next, need: null });
    } else update({ rows: next });
  };

  const dayCount = parseNumberBR(days);
  const home = draft.home ?? (summary && summary.status !== 'unknown' ? raw(summary.estimatedAvailableStock) : '');
  const projected = summary?.dailyConsumption ? Number((summary.dailyConsumption * dayCount).toFixed(6)) : null;
  const automaticNeed = projected !== null && home.trim()
    ? remainingNeed(projected, parseNumberBR(home), checkedElsewhere)
    : free ? undefined : item?.quantity;
  const rawNeed = draft.need ?? (automaticNeed === undefined ? '' : raw(automaticNeed));
  const need = rawNeed.trim() ? parseNumberBR(rawNeed) : null;
  const needInvalid = need !== null && (need < 0 || !/^\d+([.,]\d+)?$/.test(rawNeed.trim()));
  const badHome = home.trim() && !/^\d+([.,]\d+)?$/.test(home.trim());
  const badDays = product && (!Number.isInteger(dayCount) || dayCount <= 0 || dayCount > 365);

  const results = useMemo(() => {
    try {
      const entered = rows.map((r, index) => ({ ...r, label: alphabet[index] })).filter(r => r.price.trim());
      const offers = entered.map(r => parseOffer(r, unit));
      const inputs = offers.map((o, i) => {
        const terms = offerTerms(o);
        return { id: entered[i].label, label: entered[i].label, name: entered[i].name, unit,
          priceTotal: terms.group / 100, sizePerPack: o.quantity, packCount: terms.count };
      });
      const comparison = comparePrices(inputs, ref);
      const plans = need !== null && need > 0 ? chooseOffers(need, offers)
        : need === 0 ? [] : offers.map((_, i) => packagePlan(offers, inputs.map((o, j) => j === i ? o.packCount : 0), 0))
          .sort((a, b) => a.cost / a.quantity - b.cost / b.quantity);
      return { entered, offers, inputs, comparison, plans };
    } catch (e) {
      return { message: e instanceof Error ? e.message : 'Confira as opções.' };
    }
  }, [rows, unit, ref, need]);

  const apply = async (plan: Plan) => {
    if (!results.entered || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const chosen = results.entered.filter((_, i) => plan.counts[i]);
      await onApply({
        brand: product ? (chosen.length === 1 ? chosen[0].name.trim() : '') : undefined,
        quantity: plan.quantity, unit, total: plan.cost,
        name: chosen.map(r => r.name.trim() || 'Opção ' + r.label).join(' + '),
        description: results.entered.map((r, i) => plan.counts[i] ? plan.counts[i] + ' × ' + qty(results.offers[i].quantity) : '').filter(Boolean).join(' + '),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível usar essa oferta.');
    } finally {
      setSaving(false);
      busy.current = false;
    }
  };

  const best = results.comparison?.results[0];
  return <div className="space-y-4">
    {free && <div className="flex gap-2 overflow-x-auto no-scrollbar items-center">
      <span className={hint}>Exemplos</span>
      {presets.map(p => <button type="button" key={p.name}
        className="shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold px-3 py-2.5"
        onClick={() => {
          onNewComparison?.();
          update({ rows: p.rows, multi: p.rows.some(r => r.packs !== '1'), need: null });
        }}>{p.name}</button>)}
    </div>}
    <section className="bg-emerald-50 dark:bg-emerald-950/50 rounded-2xl p-3.5 space-y-2">
      {product && <div className="grid grid-cols-2 gap-3">
        <Decimal label={'Em casa (' + unit + ')'} value={home} change={v => update({ home: v, need: null })} placeholder="A conferir" />
        <Decimal label="Dias até a próxima compra" value={days} integer change={v => {
          update({ days: v, need: null });
          const next = parseNumberBR(v);
          if (Number.isInteger(next) && next > 0 && next <= 365) onDaysChange?.(next);
        }} />
      </div>}
      {product && <p className={hint}>
        {projected !== null && home.trim() ? 'Consumo previsto de ' + qty(projected) + '. ' :
          'Sem previsão completa. Ajuste a necessidade abaixo. '}
        {checkedElsewhere > 0 && qty(checkedElsewhere) + ' já no carrinho. '}
        {summary?.isEstimated && draft.home === null && 'Saldo estimado. '}
        {draft.home !== null && 'Ajuste válido só nesta simulação.'}
      </p>}
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Decimal label={'Ainda preciso comprar (' + unit + ')'} value={rawNeed} change={v => update({ need: v })} placeholder="Opcional" />
        </div>
        {draft.need !== null && automaticNeed !== undefined && <button type="button" className={action} onClick={() => update({ need: null })}>Recalcular</button>}
      </div>
      {badDays || badHome || needInvalid ? <p className="text-xs text-rose-700 dark:text-rose-300">Confira as quantidades e use um prazo de 1 a 365 dias.</p>
        : need === null ? <p className={hint}>Preencha para combinar tamanhos e gastar menos no caixa.</p>
        : need === 0 ? <p className="text-sm font-semibold">Você já tem o suficiente. Pode adiar este item.</p> : null}
      {analytics?.median90 != null && <p className={hint}>Mediana paga de <strong>{formatUnitPriceBRL(analytics.median90, analytics.normalizedUnit)}</strong>
        {' · '}{analytics.paidCount90} registros em 90 dias · Última compra em {formatDateBR(analytics.lastPaidDate)}.</p>}
    </section>
    <div className="flex flex-wrap justify-between gap-2">
      <label className="flex gap-2 items-center text-xs font-semibold">
        <input type="checkbox" checked={multi} className="h-4 w-4 accent-emerald-600" onChange={e =>
          update({ multi: e.target.checked, rows: e.target.checked ? rows : rows.map(r => ({ ...r, packs: '1' })) })} />
        Fardos ou vários rolos
      </label>
      <button type="button" className={action} onClick={() => {
        onNewComparison?.();
        const next = initialDraft(product, free ? undefined : item, dayCount || initialDays);
        next.rows[0].price = '';
        update(next);
        setReference(undefined);
      }}><RotateCcw size={14} /> Limpar</button>
    </div>
    <div className={'grid gap-3 ' + (inMarket ? '' : 'md:grid-cols-2')}>
      {rows.map((r, i) => {
        const set = (patch: Partial<Row>) => change(i, patch);
        const label = alphabet[i];
        const result = results.comparison?.results.find(x => x.id === label);
        const entry = results.inputs?.find(x => x.id === label);
        const size = parseNumberBR(r.size) * parseNumberBR(r.packs);
        const target = analytics?.cheapLimit && size > 0 && getUnitFamily(r.unit) === getUnitFamily(unit)
          ? analytics.cheapLimit / normalizeUnitPrice(1, 1, size, r.unit).pricePerRefUnit : null;
        return <section key={label} className="rounded-2xl border border-slate-200 dark:border-slate-700 p-3 bg-white dark:bg-slate-900 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="rounded-lg px-2 py-1 text-sm font-bold text-white bg-emerald-700">{label}</span>
            <input value={r.name} aria-label={'Nome da opção ' + label} onChange={e => set({ name: e.target.value })}
              className="min-w-0 flex-1 text-sm font-semibold bg-transparent" placeholder={product ? "Marca" : "Marca ou descrição"} />
            {rows.length > 2 && <button type="button" aria-label={'Remover opção ' + label} className="p-2" onClick={() => update({ rows: rows.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>}
          </div>
          <div className={'grid gap-2 ' + (multi ? 'grid-cols-2' : 'grid-cols-[1.15fr_1fr_0.8fr]')}>
            <Decimal label="Etiqueta (R$)" value={r.price} change={v => set({ price: v })} placeholder="0,00" />
            {multi && <Decimal label="Itens por fardo" value={r.packs} change={v => set({ packs: v })} integer />}
            <Decimal label={multi ? 'Tam. de cada item' : 'Conteúdo'} value={r.size} change={v => set({ size: v })} placeholder="500" />
            <label className="text-xs font-medium">Unidade
              <select className={input} value={r.unit} onChange={e => set({ unit: e.target.value as UnitCode })}>
                {UNIT_LIST.filter(u => free || u.family === getUnitFamily(unit)).map(u => <option key={u.code} value={u.code}>{u.code}</option>)}
              </select>
            </label>
          </div>
          {target !== null && <p className={hint}>Preço-alvo por embalagem até <b>{formatBRL(target)}</b>.</p>}
          <select aria-label={'Promoção da opção ' + label} className={input + ' text-sm'} value={r.kind} onChange={e => set({ kind: e.target.value as Row['kind'] })}>
            <option value="regular">Preço normal</option>
            <option value="club">Preço de clube</option>
            <option value="second">Desconto na 2ª unidade</option>
            <option value="bundle">Leve X, pague Y</option>
          </select>
          {r.kind === 'second' && <Decimal label="Desconto da segunda unidade (%)" value={r.discount} change={v => set({ discount: v })} />}
          {r.kind === 'club' && <div className="grid grid-cols-2 gap-3">
            <Decimal label="Clube (R$)" value={r.club} change={v => set({ club: v })} />
            <label className="text-xs flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={r.member} onChange={e => set({ member: e.target.checked })} />
              Sou do clube
            </label>
          </div>}
          {r.kind === 'bundle' && <div className="grid grid-cols-2 gap-3">
            <Decimal label="Leve" value={r.take} integer change={v => set({ take: v })} />
            <Decimal label="Pague" value={r.pay} integer change={v => set({ pay: v })} />
          </div>}
          {entry && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <b>{formatUnitPriceBRL(normalizeUnitPrice(entry.priceTotal, entry.packCount, entry.sizePerPack, unit, ref).pricePerRefUnit, ref)}</b>
            {result && <span className={action}>{result.isTie ? 'Empate' : result.isWinner
              ? <><Check size={15} /> Menor preço por {ref}</>
              : '+' + formatPercentBR(result.percentMoreExpensive, 1)}</span>}
          </div>}
          {entry && entry.packCount > 1 && <p className={hint}>Promoção a cada {entry.packCount} embalagens por {formatBRL(entry.priceTotal)}. Avulsas por {formatBRL(parseNumberBR(r.price))}.</p>}
          {result && !result.isWinner && <p className={hint}>Para empatar, {result.packCount > 1 ? 'o conjunto' : 'a embalagem'} deveria custar {formatBRL(result.breakEvenPrice)}.</p>}
        </section>;
      })}
    </div>
    <div className="flex flex-wrap justify-between gap-2">
      <button type="button" disabled={rows.length >= 6} className={action + ' disabled:opacity-40'}
        onClick={() => update({ rows: [...rows, row(unit)] })}><Plus size={15} /> Adicionar opção</button>
      {refs.length > 1 && <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
        {refs.map(r => <button key={r} type="button" onClick={() => setReference(r)} className={'text-xs font-medium px-2 py-1.5 rounded-lg ' + (r === ref ? 'bg-white dark:bg-slate-700 shadow-sm' : '')}>por {r}</button>)}
      </div>}
    </div>
    {results.message && <p className="text-sm text-rose-700 dark:text-rose-300" role="alert">{results.message}</p>}
    {storageBlocked && <p className={hint}>Este aparelho não conseguiu salvar o rascunho das ofertas.</p>}
    {product && <BrandAdvice product={product} unit={ref} offers={(results.inputs ?? []).map(x => ({
      name: x.name ?? '', price: normalizeUnitPrice(x.priceTotal, x.packCount, x.sizePerPack, unit, ref).pricePerRefUnit,
    }))} />}
    {best && !results.comparison!.isTie && <p className={hint}>A opção {best.label} custa {formatPercentBR(results.comparison!.headlinePercentDiff, 1)} menos por {ref} que a mais cara.</p>}
    {results.plans && !badDays && !badHome && !needInvalid && results.plans.map((plan, i) => {
      const detail = plan.counts.map((count, j) => count > 0 ? count + ' × ' + results.entered[j].label + ' (' + qty(results.offers[j].quantity) + ')' : '').filter(Boolean).join(' + ');
      return <section key={plan.counts.join('-')} className={'rounded-2xl p-4 space-y-2 ' +
        (i === 0 ? 'bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800' : 'bg-slate-100 dark:bg-slate-800')}>
        <div className="flex justify-between items-center gap-2">
          <p className="text-sm font-semibold">{i ? 'Alternativa' : need === null ? 'Menor preço por ' + ref : 'Menor gasto no caixa'}</p>
          <strong className="text-lg tabular-nums">{formatBRL(plan.cost)}</strong>
        </div>
        <p className="text-sm">{detail}</p>
        <p className={hint}>Total de {qty(plan.quantity)} · {formatUnitPriceBRL(normalizeUnitPrice(plan.cost, 1, plan.quantity, unit, ref).pricePerRefUnit, ref)}
          {need !== null && (plan.surplus > 0 ? ' · Sobram ' + qty(plan.surplus) : ' · Sem sobra')}</p>
        <button type="button" disabled={saving} onClick={() => apply(plan)}
          className={'w-full flex justify-center items-center gap-2 min-h-11 rounded-xl text-sm font-semibold cursor-pointer ' +
            (i === 0 ? 'bg-emerald-700 text-white' : 'border border-slate-300 dark:border-slate-600')}>
          {inMarket ? 'Usar no carrinho' : item ? 'Substituir na lista' : 'Usar na lista'} <ArrowRight size={16} />
        </button>
      </section>;
    })}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
  </div>;
}
