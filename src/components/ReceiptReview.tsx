import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { compareReceipt, receiptLineTotal } from '../db/checkout.ts';
import { db, isReceiptAlreadyImported } from '../db/database.ts';
import { formatBRL, formatQty, parseNumberBR } from '../lib/format.ts';
import { areUnitsCompatible, UNIT_LIST } from '../lib/units.ts';
import type { ParsedReceiptData, ParsedReceiptItem, Product, Purchase, UnitCode } from '../types/domain.ts';

export function emptyReceiptRow(locationId: string): ParsedReceiptItem {
  return {
    rawName: '', suggestedProductName: '', matchedProductId: '', quantity: 1, unit: 'un',
    unitPrice: 0, discount: 0, totalPrice: 0, confidence: 'high', targetLocationId: locationId, include: true,
  };
}

const inputStyle = 'min-w-0 w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-sm text-slate-900 dark:text-slate-100';
const panel = 'rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3';
const note = 'rounded-xl bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-900 dark:text-amber-200';

function DecimalField({ value, onChange, label, precision = 2 }: {
  value: number; onChange: (next: number) => void; label: string; precision?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="block min-w-0 text-xs space-y-1">
      <span>{label}</span>
      <input
        className={inputStyle + ' font-mono tabular-nums'}
        inputMode="decimal" type="text"
        data-field={precision === 4 ? 'qty' : 'price'}
        placeholder={precision === 2 ? '0,00' : '0'}
        value={draft ?? (value ? String(value).replace('.', ',') : '')}
        onBlur={() => setDraft(null)}
        onChange={event => {
          const raw = event.target.value;
          if (!/^\d*([.,]\d*)?$/.test(raw) || (raw.split(/[,.]/)[1]?.length ?? 0) > precision) return;
          setDraft(raw);
          onChange(parseNumberBR(raw));
        }}
      />
    </label>
  );
}

export function ReceiptReview({ data, setData, products, linked, locationId, onConfirm, onCancel, disabled }: {
  data: ParsedReceiptData;
  setData: (next: ParsedReceiptData) => void;
  products: Product[];
  linked?: Purchase;
  locationId: string;
  onConfirm: (confirmRemovals: boolean) => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  const [approved, setApproved] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [active, setActive] = useState(-1);
  const sections = useRef(new Map<number, HTMLElement>());
  const bottom = useRef<HTMLDivElement>(null);
  const totals = useRef<HTMLElement>(null);
  const issues = data.items.flatMap((row, index) => {
    if (row.include === false) return [];
    const chosen = products.find(p => p.id === row.matchedProductId);
    const issue = (field: string, reason: string) => [{ index, field, reason }];
    if (row.matchedProductId && !chosen) return issue('product', 'Selecione o produto');
    if (!chosen && !(row.suggestedProductName || row.rawName || '').trim()) return issue('name', 'Informe o nome');
    if (chosen && !areUnitsCompatible(row.unit, chosen.unit)) return issue('unit', 'Confira a unidade em ' + chosen.unit);
    if (!(row.quantity > 0)) return issue('qty', 'Corrija a quantidade');
    if (!(receiptLineTotal(row) > 0)) return issue('price', 'Informe o total');
    if (row.confidence === 'low') return issue('product', 'Leitura incerta');
    return [];
  });
  function jump(index: number, field = 'product') {
    setShowItems(true);
    setActive(index);
    requestAnimationFrame(() => {
      const el = sections.current.get(index);
      const control = el?.querySelector<HTMLElement>('[data-field="' + field + '"]');
      control?.focus({ preventScroll: true });
      (control ?? el)?.scrollIntoView({ block: 'center' });
    });
  }
  const next = issues.find(i => i.index > active) ?? issues.find(i => i.index !== active);
  const duplicate = useLiveQuery(() => isReceiptAlreadyImported(data.accessKey), [data.accessKey]);
  const oldRows = useLiveQuery(() => linked
    ? db.purchaseItems.where('purchaseId').equals(linked.id).toArray()
    : [], [linked?.id]);
  const review = useMemo(() => {
    if (!oldRows) return {};
    try {
      return { result: compareReceipt(data, oldRows, products) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Confira os itens.' };
    }
  }, [oldRows, data, products]);
  const selected = data.items.filter(it => it.include !== false);
  const sum = review.result?.sum ?? selected.reduce((s, row) => s + receiptLineTotal(row), 0);
  const mismatch = data.totalAmount > 0 && Math.abs(data.totalAmount - sum) > 0.005;
  const key = data.accessKey.replace(/\D/g, '');
  const invalidKey = Boolean(key.length && key.length !== 44);
  const changes = review.result?.differences ?? [];
  const removals = changes.some(g => g.qty === 0);
  const needsConfirmation = removals || mismatch || selected.some(row => row.confidence === 'low');
  const expanded = !linked || showItems || Boolean(review.error);

  function patch(change: Partial<ParsedReceiptData>) {
    setApproved(false);
    setData({ ...data, ...change });
  }

  function editRow(idx: number, change: Partial<ParsedReceiptItem>) {
    if ('quantity' in change || 'unit' in change) change.packageContent = undefined;
    setShowItems(true);
    patch({ items: data.items.map((row, i) => i === idx ? { ...row, ...change } : row) });
  }

  return (
    <div className="space-y-4">
      <section ref={totals} className={panel}>
        <h2 className="text-base font-semibold">Conferir cupom</h2>
        {issues.length > 0 && <button type="button" className={note + ' w-full text-left font-semibold'} onClick={() => jump(issues[0].index, issues[0].field)}>
          {issues.length} {issues.length === 1 ? 'item para conferir' : 'itens para conferir'} · Ir ao primeiro ↓
        </button>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1 text-xs">
            <span>Supermercado</span>
            <input className={inputStyle} value={data.supermarketName} onChange={e => patch({ supermarketName: e.target.value })} />
          </label>
          <label className="space-y-1 text-xs min-w-0">
            <span>Data da compra</span>
            <input type="date" className={inputStyle} value={data.purchaseDate} onChange={e => patch({ purchaseDate: e.target.value })} />
          </label>
          <DecimalField label="Total do cupom (R$)" value={data.totalAmount} onChange={totalAmount => patch({ totalAmount })} />
          <div className="text-xs space-y-1">
            <span>Soma dos itens selecionados</span>
            <p className="flex items-center min-h-[42px] text-base font-semibold tabular-nums">
              {formatBRL(sum)}
            </p>
          </div>
        </div>
        <label className="block text-xs space-y-1">
          <span>Chave fiscal de 44 dígitos (opcional)</span>
          <input className={inputStyle} inputMode="numeric" value={data.accessKey}
            onChange={e => patch({ accessKey: e.target.value.replace(/\D/g, '') })} />
        </label>
        {(invalidKey || duplicate) && <p role="alert" className={note}>
          {duplicate ? 'Este cupom já foi importado.' : 'Chave incompleta. Confira os 44 dígitos.'}
        </p>}
        {data.warnings?.map((warning, i) => {
          const idx = Number(warning.match(/(?:item|linha)\s*#?\s*(\d+)\b/i)?.[1]) - 1;
          return data.items[idx] ? <button type="button" key={i} className={note + ' text-left'} onClick={() => jump(idx, issues.find(p => p.index === idx)?.field)}>{warning} →</button>
            : <p key={i} className={note}>{warning}</p>;
        })}
      </section>

      {linked && review.result && (
        <section className={panel}>
          <h3 className="font-semibold text-sm">Diferenças na compra</h3>
          <p className="text-sm">
            {linked.totalPending || !linked.totalAmount ? 'Total pendente' : formatBRL(linked.totalAmount)}
            {' → '}<strong>{formatBRL(data.totalAmount || sum)}</strong>
          </p>
          {changes.length === 0 && <p className="text-sm">As quantidades e os preços dos itens conferem. O estoque será mantido.</p>}
          {changes.map((g, idx) => (
            <div key={idx} className="border-t border-slate-200 dark:border-slate-700 pt-2 text-sm">
              <p className="font-semibold">{g.name}</p>
              <p>{g.oldQty ? formatQty(g.oldQty, g.unit) : 'Item novo'} → {g.qty ? formatQty(g.qty, g.unit) : 'Remover da compra'}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {g.oldPending ? 'Preço pendente' : formatBRL(g.oldTotal)} → {formatBRL(g.total)}
              </p>
            </div>
          ))}
          <button type="button" onClick={() => setShowItems(!showItems)}
            className="min-h-[42px] text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            {showItems ? 'Ver só diferenças' : 'Conferir ou editar todos os itens (' + data.items.length + ')'}
          </button>
        </section>
      )}

      {expanded && <div className="space-y-3">
        {data.items.map((item, idx) => (
          <section key={idx} ref={el => { if (el) sections.current.set(idx, el); else sections.current.delete(idx); }}
            className={panel + (idx === active ? ' ring-2 ring-amber-500' : '')}>
            <label className="flex gap-2 items-center text-sm font-semibold">
              <input type="checkbox" checked={item.include !== false} className="w-5 h-5 accent-emerald-600"
                onChange={e => editRow(idx, { include: e.target.checked })} />
              {idx + 1}. {item.rawName || item.suggestedProductName || 'Sem nome'}
            </label>
            {item.rawName && item.suggestedProductName !== item.rawName && <p className="text-xs">Nome sugerido · {item.suggestedProductName}</p>}
            {item.packageContent && <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950 p-3 text-sm">
              <strong>{item.packageContent.count} × {formatQty(item.packageContent.size, item.packageContent.unit)} = {formatQty(item.quantity, item.unit)} no estoque</strong>
              <p>Selecione o mesmo produto para somar tamanhos diferentes. A quantidade abaixo é o conteúdo total.</p>
              <button type="button" className="underline py-2" onClick={() => editRow(idx, {
                quantity: item.packageContent!.count, unit: 'un', unitPrice: item.totalPrice / item.packageContent!.count,
                matchedProductId: '', suggestedProductName: item.rawName,
              })}>Contar por unidade</button>
            </div>}
            {item.confidence === 'low' && <p className={note}>Leitura incerta. Confira os valores e a associação.</p>}
            <select data-field="product" aria-label={'Produto da despensa ' + (idx + 1)} className={inputStyle} value={item.matchedProductId ?? ''}
              onChange={e => editRow(idx, { matchedProductId: e.target.value })}>
              <option value="">Criar produto novo</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}{p.brand ? ' · ' + p.brand : ''} ({p.unit})</option>)}
            </select>
            {!item.matchedProductId && <input data-field="name" className={inputStyle} value={item.suggestedProductName} placeholder="Nome do produto"
              aria-label={'Nome do produto ' + (idx + 1)} onChange={e => editRow(idx, { suggestedProductName: e.target.value })} />}
            <div className="grid grid-cols-[1fr_0.8fr_1fr] gap-2">
              <DecimalField label="Quantidade" precision={4} value={item.quantity} onChange={quantity => editRow(idx, { quantity })} />
              <label className="block min-w-0 space-y-1 text-xs">
                <span>Unidade</span>
                <select data-field="unit" className={inputStyle} value={item.unit} onChange={e => editRow(idx, { unit: e.target.value as UnitCode })}>
                  {UNIT_LIST.map(u => <option key={u.code} value={u.code}>{u.shortLabel}</option>)}
                </select>
              </label>
              <DecimalField label="Total (R$)" value={item.totalPrice} onChange={totalPrice => editRow(idx, { totalPrice, unitPrice: 0 })} />
            </div>
            {active === idx && <div className="flex flex-wrap gap-3 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              {item.confidence === 'low' && <button type="button" className="py-3" onClick={() => editRow(idx, { confidence: 'high' })}>Conferi este item</button>}
              {next && <button type="button" className="py-3" onClick={() => jump(next.index, next.field)}>Próximo aviso →</button>}
              <button type="button" className="py-3" onClick={() => bottom.current?.scrollIntoView({ block: 'center' })}>Voltar ao resumo</button>
            </div>}
          </section>
        ))}
        <button type="button" className="flex items-center gap-2 min-h-[44px] text-sm font-semibold text-emerald-700 dark:text-emerald-300"
          onClick={() => { setShowItems(true); patch({ items: [...data.items, emptyReceiptRow(locationId)] }); }}>
          <Plus className="w-4 h-4" /> Adicionar item
        </button>
      </div>}
      <div ref={bottom} className="space-y-2">
        {issues.map(({ index, field, reason }) => <button type="button" key={index}
          className={note + ' block w-full text-left font-semibold'} onClick={() => jump(index, field)}>
          Item {index + 1} · {data.items[index].rawName || data.items[index].suggestedProductName || 'Sem nome'} — {reason} →
        </button>)}
        {review.error && !issues.length && <p role="alert" className={note}>{review.error}</p>}
      </div>
      {needsConfirmation && (
        <div className={note + ' space-y-2'}>
          {removals && <p>Itens ausentes serão retirados da compra e descontados da despensa. Se faltou ler um trecho da nota, complete os itens antes de confirmar.</p>}
          {mismatch && <button type="button" className="text-left underline py-2" onClick={() => {
            const input = totals.current?.querySelector<HTMLInputElement>('[data-field="price"]');
            input?.focus({preventScroll:true}); input?.scrollIntoView({block:'center'});
          }}>O total difere da soma. Conferir {formatBRL(data.totalAmount)} →</button>}
          {selected.some(row => row.confidence === 'low') && <p>Há itens com leitura incerta.</p>}
          <label className="flex min-h-[44px] gap-2 items-center">
            <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={approved} onChange={e => setApproved(e.target.checked)} />
            Conferi e aceito as diferenças
          </label>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-medium cursor-pointer">
          Cancelar
        </button>
        <button type="button" onClick={() => onConfirm(approved)}
          disabled={disabled || duplicate || invalidKey || !review.result || (needsConfirmation && !approved)}
          className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">
          {linked ? 'Conferir esta compra' : 'Registrar nova compra'}
        </button>
      </div>
    </div>
  );
}
