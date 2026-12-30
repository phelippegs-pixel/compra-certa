import { createContext, useContext, useState } from 'react';
import type { Product, FamilyMember, Purchase, PurchaseItem, PriceRecord, BrandRating, BrandReview } from '../types/domain.ts';
import { db } from '../db/database.ts';
import { normalizeText as key, formatDateBR, formatUnitPriceBRL } from '../lib/format.ts';
import { advice, brandHistory, reviewsFor } from '../lib/brands.ts';

export const BrandContext = createContext<{
  products: Product[]; familyMembers: FamilyMember[]; purchases: Purchase[];
  purchaseItems: PurchaseItem[]; priceRecords: PriceRecord[];
}>({ products: [], familyMembers: [], purchases: [], purchaseItems: [], priceRecords: [] });

const labels = {
  favorite: '❤️ Favorita', good: '👍 Gostei', regular: '😐 Regular',
  bad: '👎 Não gostei', never: '🚫 Nunca mais comprar',
};
const field = 'w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm';
const action = 'rounded-xl bg-emerald-700 text-white px-4 py-2 font-semibold';
const box = 'my-3 rounded-2xl border border-slate-200 dark:border-slate-700 p-3 text-sm text-slate-800 dark:text-slate-100';
const person = (members: FamilyMember[], id: string) => members.find(m => m.id === id)?.name ?? 'Casa';

export function BrandSummary({ product }: { product: Product }) {
  const { products, familyMembers } = useContext(BrandContext);
  return <>{reviewsFor(product, products).map(r => <p key={JSON.stringify([r.owner,r.brand,r.memberId])}
    className="text-xs mt-1 break-words">{labels[r.rating]} · {r.brand} · {person(familyMembers,r.memberId)}
    {r.note && ' — ' + r.note}</p>)}</>;
}

export function BrandAdvice({ product, offers, unit }: {
  product: Product; offers: { name: string; price: number }[]; unit: string;
}) {
  const { products, familyMembers } = useContext(BrandContext);
  const reviews = reviewsFor(product, products);
  return <>{[...new Set(reviews.map(r => r.memberId))].map(id =>
    advice(reviews.filter(r => r.memberId === id), offers).map(({ review, price, limit }, i) =>
      <p key={id + ':' + i} className="text-sm font-medium">
        {person(familyMembers,id)} · {review.brand} · {labels[review.rating]}
        {limit != null && (' · ' + (price <= limit + 1e-9 ? 'Dentro do limite' : 'Acima do limite') +
          ' de ' + formatUnitPriceBRL(limit, unit) + ' (+' + review.premium + '%)')}
      </p>))}</>;
}

function Editor({ product, initial, close }: {
  product: Product; initial: BrandReview; close: () => void;
}) {
  const { familyMembers } = useContext(BrandContext);
  const [value, set] = useState(initial);
  const [error, fail] = useState('');
  const save = async (remove = false) => {
    if (!value.brand.trim() || !Number.isFinite(value.premium) || value.premium < 0) {
      fail('Confira a marca e o percentual.');
      return;
    }
    try {
      const count = await db.products.update(product.id, current => {
        const rest = (current.brandReviews ?? []).filter(r =>
          r.memberId !== value.memberId || key(r.brand) !== key(value.brand));
        current.brandReviews = remove ? rest : [...rest, { ...value, brand: value.brand.trim(), note: value.note.trim() }];
        current.lastUpdatedAt = new Date().toISOString();
      });
      if (!count) throw Error();
      close();
    } catch { fail('Não foi possível salvar. Tente novamente.'); }
  };
  return <div className="space-y-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-3">
    <strong>{value.brand} · {person(familyMembers,value.memberId)}</strong>
    <div className="flex flex-wrap gap-2">{(Object.keys(labels) as BrandRating[]).map(r =>
      <button type="button" key={r} aria-pressed={value.rating === r}
        className={value.rating === r ? action : 'rounded-xl border p-2'}
        onClick={() => set({...value,rating:r})}>{labels[r]}</button>)}</div>
    <textarea className={field} placeholder="O que achou? (opcional)" value={value.note}
      onChange={e => set({...value,note:e.target.value})} />
    {value.rating === 'favorite' && <label>Até quanto pagar a mais que uma marca aprovada (%)
      <input className={field} type="number" min="0" value={value.premium}
        onChange={e => set({...value,premium:Number(e.target.value)})} /></label>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-3 items-center">
      <button type="button" className={action} onClick={() => save()}>Salvar avaliação</button>
      <button type="button" onClick={close}>Cancelar</button>
      {product.brandReviews?.some(r => r.memberId === value.memberId && key(r.brand) === key(value.brand)) &&
        <button type="button" onClick={() => save(true)}>Limpar avaliação</button>}
    </div>
  </div>;
}

function history(data: React.ContextType<typeof BrandContext>, p: Product) {
  return brandHistory(p, data.purchaseItems, data.purchases, data.priceRecords);
}

export function BrandPanel({ product }: { product: Product }) {
  const data = useContext(BrandContext);
  const [member, select] = useState('');
  const id = member || data.familyMembers[0]?.id || 'member_owner';
  const [brand, type] = useState('');
  const [editing, edit] = useState('');
  const { rows, missing } = history(data,product);
  const current = product.brandReviews?.find(r => r.memberId === id && key(r.brand) === key(editing));
  return <details className={box}>
    <summary className="cursor-pointer font-semibold">Minhas marcas · {rows.length}</summary>
    <div className="space-y-3 mt-3">
      <BrandSummary product={product} />
      {data.familyMembers.length > 1 && <select className={field} aria-label="Quem está avaliando" value={id}
        onChange={e => {select(e.target.value); edit('');}}>
        {data.familyMembers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
      {rows.map(r => <button type="button" className={field + ' text-left'} key={key(r.brand)} onClick={() => edit(r.brand)}>
        <b>{r.brand}</b> · {r.orders.size} compra(s)
        {r.last && ' · ' + formatUnitPriceBRL(r.last.normalizedPrice,r.last.normalizedUnit) + ' em ' + formatDateBR(r.last.date)}
        <span className="block underline">{product.brandReviews?.some(v => v.memberId === id && key(v.brand) === key(r.brand)) ? 'Editar' : 'Avaliar'}</span>
      </button>)}
      {missing.map(i => <button type="button" key={i.id} className="block underline" onClick={async () => {
        const name = window.prompt('Qual marca comprou?')?.trim();
        if (!name) return;
        try {
          await db.transaction('rw', db.purchaseItems, db.priceRecords, async () => {
            await db.purchaseItems.update(i.id,{brand:name});
            const lines = (await db.purchaseItems.where('purchaseId').equals(i.purchaseId).toArray()).filter(l => l.productId === product.id);
            if (lines.length === 1) await db.priceRecords.where('productId').equals(product.id)
              .filter(p => p.purchaseId === i.purchaseId && !p.brand).modify({brand:name});
          });
          edit(name);
        } catch { window.alert('Erro ao registrar a marca.'); }
      }}>Informar marca · {formatDateBR(i.date)} · {i.quantity} {i.unit}</button>)}
      <input className={field} placeholder="Outra marca" value={brand} onChange={e => type(e.target.value)} />
      <button type="button" className="underline" disabled={!brand.trim()} onClick={() => edit(brand.trim())}>Avaliar outra marca</button>
      {editing && <Editor key={editing + id} product={product} initial={current ?? {
        memberId:id, brand:editing, rating:'good', premium:15, note:'',
      }} close={() => {edit(''); type('');}} />}
    </div>
  </details>;
}

export function BrandHistory() {
  const data = useContext(BrandContext);
  const [search, find] = useState('');
  const [pending, filter] = useState(false);
  const [open, toggle] = useState(false);
  return <details className={box} onToggle={e => toggle(e.currentTarget.open)}>
    <summary className="font-semibold cursor-pointer">Minhas preferências · Marcas e compras</summary>
    <input className={field + ' my-3'} value={search} placeholder="Buscar produto ou marca" onChange={e => find(e.target.value)} />
    <label><input type="checkbox" checked={pending} onChange={e => filter(e.target.checked)} /> Produtos para avaliar</label>
    {open && data.products.map(p => {
      const {rows,missing} = history(data,p);
      if (!key([p.name,...rows.map(r => r.brand)].join(' ')).includes(key(search))) return null;
      if (pending && !missing.length && !rows.some(r => r.orders.size && !p.brandReviews?.some(v => key(v.brand) === key(r.brand)))) return null;
      if (!rows.length && !missing.length && !search) return null;
      return <article key={p.id} className="mt-4"><strong>{p.name}</strong>
        <BrandSummary product={p} /><BrandPanel product={p} /></article>;
    })}
    <p className="mt-3 text-xs">Para avaliar outras marcas, busque o produto pelo nome.</p>
  </details>;
}
