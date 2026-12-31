import { useContext, useState } from 'react';
import { BrandContext } from './Brands.tsx';
import { linkStock } from '../db/linkStock.ts';
import { packageLabel } from '../lib/content.ts';
import { areUnitsCompatible, convertQuantity } from '../lib/units.ts';
import { formatQty, parseNumberBR } from '../lib/format.ts';
import type { Product } from '../types/domain.ts';

export function LinkStock({ product, onToast }: { product: Product; onToast: (message: string, tone?: 'success' | 'error') => void }) {
  const { products } = useContext(BrandContext);
  const [id, setId] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  if (!['kg','g','ml','L'].includes(product.unit)) return null;
  const others = products.filter(p => {
    if (p.id === product.id || !!p.isDemo !== !!product.isDemo) return false;
    const pack = packageLabel(p.name);
    return p.unit === 'un' ? !pack || areUnitsCompatible(pack.unit, product.unit) : areUnitsCompatible(p.unit, product.unit);
  }).sort((a,b) => a.name.localeCompare(b.name,'pt-BR'));
  const selected = others.find(p => p.id === id);
  const factor = selected && selected.unit !== 'un' ? convertQuantity(1, selected.unit, product.unit) : parseNumberBR(amount);
  const add = (selected?.currentStock ?? 0) * factor;
  return <details className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-sm">
    <summary className="font-semibold cursor-pointer py-1">Juntar embalagens no mesmo estoque</summary>
    <p className="my-2">Escolha um cadastro duplicado para transferir o saldo, a lista e os preços para {product.name}. Vale a meta deste produto.</p>
    <select aria-label="Cadastro para juntar" className="p-3 border rounded-xl w-full bg-white dark:bg-slate-900" disabled={busy} value={selected?.id ?? ''} onChange={e=>{
      setId(e.target.value);
      const pack = packageLabel(others.find(p=>p.id===e.target.value)?.name ?? '');
      setAmount(pack ? String(convertQuantity(pack.size, pack.unit, product.unit)).replace('.', ',') : '');
    }}>
      <option value="">Escolha a outra embalagem</option>
      {others.map(p=><option key={p.id} value={p.id}>{p.name} · {formatQty(p.currentStock, p.unit)}</option>)}
    </select>
    {selected && <div className="mt-3 space-y-3">
      {selected.unit === 'un' && <label className="block">Conteúdo de cada unidade em {product.unit}
        <input className="w-full p-3 rounded-lg border bg-transparent" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/>
      </label>}
      {factor > 0 && <p>Saldo cadastrado de {formatQty(product.currentStock, product.unit)} + {formatQty(add, product.unit)} = <strong>{formatQty(product.currentStock + add, product.unit)}</strong>. O disponível desconta vencimentos e consumo estimado.</p>}
      <button type="button" disabled={busy || !(factor > 0)} className="rounded-xl p-3 bg-emerald-700 text-white disabled:opacity-50" onClick={async()=>{
        if (!confirm('Juntar ' + selected.name + ' em ' + product.name + '? O cadastro separado ficará arquivado. A mudança vale para toda a casa.')) return;
        setBusy(true);
        try {
          await linkStock(product, selected, factor);
          setId(''); setAmount(''); onToast('Estoque unificado.', 'success');
        } catch (e) { onToast(e instanceof Error ? e.message : 'Confira os saldos.', 'error'); }
        finally { setBusy(false); }
      }}>Juntar estoque</button>
    </div>}
  </details>;
}
