import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { compareReceipt, receiptLineTotal } from '../db/checkout.ts';
import { db, isReceiptAlreadyImported } from '../db/database.ts';
import { formatBRL, formatQty, parseNumberBR } from '../lib/format.ts';
import { UNIT_LIST } from '../lib/units.ts';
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
    setShowItems(true);
    patch({ items: data.items.map((row, i) => i === idx ? { ...row, ...change } : row) });
  }

  return (
    <div className="space-y-4">
      <section className={panel}>
        <h2 className="text-base font-semibold">Conferir cupom</h2>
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
        {data.warnings?.map((warning, i) => <p key={i} className={note}>{warning}</p>)}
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
          <section key={idx} className={panel}>
            <label className="flex gap-2 items-center text-sm font-semibold">
              <input type="checkbox" checked={item.include !== false} className="w-5 h-5 accent-emerald-600"
                onChange={e => editRow(idx, { include: e.target.checked })} />
              {item.rawName || 'Item ' + (idx + 1)}
            </label>
            {item.rawName && item.suggestedProductName !== item.rawName && <p className="text-xs">Nome sugerido · {item.suggestedProductName}</p>}
            {item.confidence === 'low' && <p className={note}>Leitura incerta. Confira os valores e a associação.</p>}
            <select aria-label={'Produto da despensa ' + (idx + 1)} className={inputStyle} value={item.matchedProductId ?? ''}
              onChange={e => editRow(idx, { matchedProductId: e.target.value })}>
              <option value="">Criar produto novo</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}{p.brand ? ' · ' + p.brand : ''} ({p.unit})</option>)}
            </select>
            {!item.matchedProductId && <input className={inputStyle} value={item.suggestedProductName} placeholder="Nome do produto"
              aria-label={'Nome do produto ' + (idx + 1)} onChange={e => editRow(idx, { suggestedProductName: e.target.value })} />}
            <div className="grid grid-cols-[1fr_0.8fr_1fr] gap-2">
              <DecimalField label="Quantidade" precision={4} value={item.quantity} onChange={quantity => editRow(idx, { quantity })} />
              <label className="block min-w-0 space-y-1 text-xs">
                <span>Unidade</span>
                <select className={inputStyle} value={item.unit} onChange={e => editRow(idx, { unit: e.target.value as UnitCode })}>
                  {UNIT_LIST.map(u => <option key={u.code} value={u.code}>{u.shortLabel}</option>)}
                </select>
              </label>
              <DecimalField label="Total (R$)" value={item.totalPrice} onChange={totalPrice => editRow(idx, { totalPrice, unitPrice: 0 })} />
            </div>
          </section>
        ))}
        <button type="button" className="flex items-center gap-2 min-h-[44px] text-sm font-semibold text-emerald-700 dark:text-emerald-300"
          onClick={() => { setShowItems(true); patch({ items: [...data.items, emptyReceiptRow(locationId)] }); }}>
          <Plus className="w-4 h-4" /> Adicionar item
        </button>
      </div>}
      {review.error && <p role="alert" className={note}>{review.error}</p>}
      {needsConfirmation && (
        <div className={note + ' space-y-2'}>
          {removals && <p>Itens ausentes serão retirados da compra e descontados da despensa. Se faltou ler um trecho da nota, complete os itens antes de confirmar.</p>}
          {mismatch && <p>O total difere da soma. O gasto registrado será {formatBRL(data.totalAmount)}.</p>}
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
