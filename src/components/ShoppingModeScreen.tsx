import { BrandSummary } from './Brands.tsx';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Ban, Check, Eye, EyeOff, Scale, Smartphone, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { db, finalizeShoppingSession } from '../db/database.ts';
import { computePriceAnalytics, computeProductSummary } from '../lib/calculations.ts';
import { editLine, saveChoice, undoChange, type Change } from '../lib/cartChoices.ts';
import { clearMarketDraft, readDraft, writeDraft } from '../lib/marketDraft.ts';
import { canDefer, cents, lineCost, otherCheckedQuantity, priceTier } from '../lib/offers.ts';
import { currentMonthKey, formatBRL, formatQty, formatUnitPriceBRL, parseNumberBR } from '../lib/format.ts';
import type {
  AppSettings, Category, FamilyMember, MonthlyBudget, PriceRecord, Product, Purchase,
  ShoppingListItem, StockBatch, StockMovement, Supermarket,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { ModalShell, PriceTierText } from './UIComponents.tsx';
import { MarketPrice } from './MarketPrice.tsx';
import { OfferPlanner } from './OfferPlanner.tsx';

type Props = {
  listId: string;
  items: ShoppingListItem[];
  products: Product[];
  categories: Category[];
  supermarkets: Supermarket[];
  priceRecords: PriceRecord[];
  purchases: Purchase[];
  monthlyBudgets: MonthlyBudget[];
  settings: AppSettings;
  batches: StockBatch[];
  movements: StockMovement[];
  familyMembers: FamilyMember[];
  onBack: () => void;
  onCompareProduct?: (product: Product) => void;
  onFinished: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
};

const input = 'w-full min-w-0 min-h-11 rounded-xl px-3 text-base border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950';
const secondaryButton = 'inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 rounded-xl px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 cursor-pointer';
const primaryButton = 'w-full min-h-12 rounded-2xl bg-emerald-700 text-white text-sm font-semibold shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-default';

export function ShoppingModeScreen(props: Props) {
  return <MarketSession key={props.listId} {...props} />;
}

function MarketSession({
  listId, items, products, categories, supermarkets, priceRecords, purchases,
  monthlyBudgets, settings, batches, movements, familyMembers, onBack, onFinished, onToast,
}: Props) {
  const prefix = 'cc:market:' + listId + ':';
  const list = useLiveQuery(() => db.shoppingLists.get(listId), [listId]);
  const selectedMarketId = list?.supermarketId ?? '';
  const [customName, setCustomName] = useState<string>();
  const [hideChecked, setHideChecked] = useState(() => readDraft(prefix + 'hide', false));
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [days, setDays] = useState(() => readDraft(prefix + 'days', 7));
  const [comparing, setComparing] = useState<ShoppingListItem>();
  const [change, setChange] = useState<Change>();
  const [showDefer, setShowDefer] = useState(false);
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [keepUnavailable, setKeepUnavailable] = useState(true);
  const [checkout, setCheckout] = useState(() => readDraft(prefix + 'total', ''));
  const [saving, setSaving] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const lock = useRef(false);
  const complete = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const report = (msg: string) => onToast(msg, 'warning');

  useEffect(() => {
    void db.shoppingLists.update(listId, { status: 'shopping' });
    const top = readDraft(prefix + 'top', 0);
    const frame = requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' }));
    const remember = () => {
      if (!complete.current) writeDraft(prefix + 'top', window.scrollY);
    };
    window.addEventListener('scroll', remember, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', remember);
      wakeLockRef.current?.release().catch(() => undefined);
    };
  }, [listId, prefix]);

  useEffect(() => {
    if (!comparing && !finishModalOpen && !showDefer) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [comparing, finishModalOpen, showDefer]);

  const setHorizon = (value: number) => {
    setDays(value);
    writeDraft(prefix + 'days', value);
  };
  const setMarket = async (id: string, name?: string) => {
    try {
      await db.shoppingLists.update(listId, {
        supermarketId: id || undefined, customMarketName: name, updatedAt: new Date().toISOString(),
      });
      setCustomName(undefined);
    } catch { report('Não foi possível salvar o mercado.'); }
  };
  const toggleWakeLock = async () => {
    try {
      if (wakeLockActive) {
        await wakeLockRef.current?.release();
      } else {
        if (!navigator.wakeLock) return report('Este aparelho não permite manter a tela ligada.');
        const sentinel = await navigator.wakeLock.request('screen');
        wakeLockRef.current = sentinel;
        sentinel.addEventListener('release', () => setWakeLockActive(false));
        setWakeLockActive(true);
      }
    } catch { report('Não foi possível manter a tela ligada.'); }
  };

  const lines = useMemo(() => {
    const byId = new Map(products.map(p => [p.id, p]));
    return items.filter(i => i.listId === listId).map(item => {
      const product = byId.get(item.productId ?? '');
      const summary = product && computeProductSummary(product, batches, movements, settings);
      const analytics = product && computePriceAnalytics(product, priceRecords, settings);
      const cost = lineCost(item);
      const active = !item.unavailable && !item.deferred;
      const member = familyMembers.find(m => m.id === item.assignedMemberId);
      return { item, name: product?.name ?? item.customName ?? 'Item', product, summary, analytics, cost, active, member };
    });
  }, [items, listId, products, batches, movements, priceRecords, settings, familyMembers]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof lines>();
    const byCategory = new Map(categories.map(c => [c.id, c]));
    for (const line of lines) {
      if (hideChecked && (line.item.checked || !line.active)) continue;
      const id = line.item.categoryId;
      if (!map.has(id)) map.set(id, []);
      map.get(id)!.push(line);
    }
    return [...map].map(([id, group]) => ({ id, group, category: byCategory.get(id) }))
      .sort((a, b) => (a.category?.aisleOrder ?? 99) - (b.category?.aisleOrder ?? 99));
  }, [lines, categories, hideChecked]);

  const active = lines.filter(l => l.active);
  const bought = active.filter(l => l.item.checked);
  const pendingPrices = bought.filter(l => !l.item.isPriceConfirmed || !l.cost).length;
  const unknown = active.filter(l => l.cost === null).length;
  const confirmed = bought.reduce((sum, l) => sum + (l.item.isPriceConfirmed ? cents(l.cost ?? 0) : 0), 0);
  const projected = active.reduce((sum, l) => sum + cents(l.cost ?? 0), 0);
  const month = currentMonthKey();
  const past = purchases.filter(p => p.purchaseDate.startsWith(month));
  const budget = cents(monthlyBudgets.find(b => b.monthKey === month)?.amount ?? settings.defaultBudget);
  const remaining = budget - past.reduce((sum, p) => sum + cents(p.totalAmount), 0) - projected;
  const candidates = active.filter(l => l.product && l.summary && canDefer(l.product, l.summary, days))
    .sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
  const comparingLine = lines.find(l => l.item.id === comparing?.id);
  const market = supermarkets.find(m => m.id === selectedMarketId);
  const marketName = market?.name || customName?.trim() || list?.customMarketName || 'Supermercado';
  const totalInput = checkout.trim() ? parseNumberBR(checkout) : undefined;
  const invalidTotal = totalInput !== undefined && (totalInput <= 0 || cents(totalInput) <= 0);
  const checkedTotal = bought.reduce((sum, l) => sum + cents(l.cost ?? 0), 0);

  const edit = async (item: ShoppingListItem, patch: Partial<ShoppingListItem>, undoable = false) => {
    try {
      const changed = await editLine(item, patch);
      if (undoable) setChange(changed);
      else if (change?.after.id === item.id) setChange(undefined);
    } catch (e) { report(e instanceof Error ? e.message : 'Não foi possível alterar o item.'); }
  };

  const undo = async () => {
    if (!change) return;
    try { await undoChange(change); }
    catch (e) { report(e instanceof Error ? e.message : 'Confira a lista atualizada.'); }
    finally { setChange(undefined); }
  };

  const finish = async () => {
    if (lock.current || !bought.length || invalidTotal) return;
    lock.current = true;
    setSaving(true);
    setCheckoutError('');
    try {
      const purchase = await finalizeShoppingSession({
        listId, supermarketId: market?.id, supermarketName: marketName, checkoutTotal: totalInput,
        keepUnavailableInList: keepUnavailable,
      });
      complete.current = true;
      clearMarketDraft(prefix);
      setFinishModalOpen(false);
      onToast(purchase.totalPending ? 'Compra salva. Confira o total com o cupom.' : 'Compra salva por ' + formatBRL(purchase.totalAmount) + '.');
      onFinished();
    } catch (e) {
      lock.current = false;
      setSaving(false);
      setCheckoutError(e instanceof Error ? e.message : 'Não foi possível fechar a compra. Tente novamente.');
    }
  };

  return <div className="space-y-4 pb-32">
    <div className="flex items-center justify-between gap-2">
      <button type="button" className={secondaryButton} onClick={onBack}><ArrowLeft size={18} /> Sair</button>
      <div className="flex items-center gap-2">
        <button type="button" className={secondaryButton} onClick={toggleWakeLock} aria-pressed={wakeLockActive}>
          <Smartphone size={16} /> {wakeLockActive ? 'Tela ativa' : 'Manter ligada'}
        </button>
        <button type="button" className={secondaryButton} aria-label={hideChecked ? 'Mostrar todos' : 'Mostrar só pendentes'}
          onClick={() => { setHideChecked(!hideChecked); writeDraft(prefix + 'hide', !hideChecked); }}>
          {hideChecked ? <Eye size={18} /> : <EyeOff size={18} />}
        </button>
      </div>
    </div>
    <section className="rounded-2xl p-4 space-y-3 bg-slate-900 text-white border border-slate-800">
      <div className="flex gap-2 items-center justify-between">
        <select value={selectedMarketId} aria-label="Supermercado" disabled={!list} onChange={e => setMarket(e.target.value)}
          className="min-w-0 max-w-[60%] min-h-11 rounded-xl px-2 bg-slate-800 text-sm">
          <option value="">Outro supermercado</option>
          {supermarkets.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <span className="text-xs text-right text-slate-300">{bought.length} de {active.length} no carrinho</span>
      </div>
      {!selectedMarketId && <input className="w-full min-h-11 rounded-xl px-3 bg-slate-800"
        placeholder="Nome do supermercado" aria-label="Nome do supermercado"
        value={customName ?? list?.customMarketName ?? ''} onChange={e => setCustomName(e.target.value)}
        onBlur={() => { if (customName !== undefined) void setMarket('', customName.trim()); }} />}
      <div className="rounded-full bg-slate-700 h-1.5 overflow-hidden">
        <div className="rounded-full bg-emerald-400 h-full" style={{ width: (active.length ? bought.length / active.length * 100 : 0) + '%' }} />
      </div>
      <div className="flex flex-wrap justify-between gap-3 text-xs tabular-nums">
        <div><p className="text-slate-300">Confirmado</p><strong className="text-base text-emerald-400">{formatBRL(confirmed / 100)}</strong></div>
        <div><p className="text-slate-300">Lista prevista</p><strong className="text-base">{projected ? formatBRL(projected / 100) : 'Sem preço'}</strong></div>
        {budget > 0 && <div><p className="text-slate-300">Saldo previsto</p><strong className={'text-base ' + (remaining < 0 ? 'text-rose-300' : '')}>{formatBRL(remaining / 100)}</strong></div>}
      </div>
      {(unknown > 0 || past.some(p => p.totalPending)) && <p className="text-xs text-amber-200">
        {unknown > 0 && unknown + ' sem preço na lista. '}{past.some(p => p.totalPending) && 'Há compras com total pendente. '}A previsão inclui apenas os valores conhecidos.
      </p>}
      {remaining < 0 && budget > 0 && <button type="button" className="w-full rounded-xl bg-amber-200 text-slate-950 min-h-11 p-2 text-sm font-bold"
        onClick={() => setShowDefer(true)}>O que posso adiar? · {formatBRL(-remaining / 100)} acima</button>}
    </section>

    {groups.length === 0 && <p className="text-center text-sm py-5">{hideChecked && lines.length ? 'Tudo conferido. Mostre todos para rever a lista.' : 'Sua lista está vazia.'}</p>}
    {groups.map(({ id, category, group }) => <section key={id} className="space-y-2">
      <h2 className="px-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{category?.name ?? 'Outros'}</h2>
      {group.map(({ item, name, product, summary, analytics, cost, member, active }) => {
        const tier = analytics && item.unitPrice && item.isPriceConfirmed
          ? priceTier(item.unitPrice, item.unit, analytics.median90, settings.priceCheapPct, settings.priceExpensivePct)
          : 'none';
        return <article key={item.id} className={'p-3.5 rounded-2xl space-y-3 border bg-white dark:bg-slate-900 ' +
          (item.checked ? 'border-emerald-400' : 'border-slate-200 dark:border-slate-800')}>
          <div className="flex items-center gap-2.5">
            <button type="button" aria-label={(item.checked ? 'Desmarcar ' : 'Pegar ') + name}
              onClick={() => edit(item, { checked: !item.checked, unavailable: false, deferred: false })}
              className={'w-11 h-11 rounded-xl shrink-0 border-2 flex items-center justify-center ' +
                (item.checked ? 'bg-emerald-700 text-white border-emerald-700' : 'border-slate-300 dark:border-slate-600')}>
              {item.checked && <Check size={22} />}
            </button>
            <ProductThumbnail name={name} imageDataUrl={product?.imageDataUrl} iconKey={category?.iconKey} size="sm" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold break-words">{name}</p>
              <p className="text-xs mt-0.5 text-slate-600 dark:text-slate-300">
                <b>{formatQty(item.quantity, item.unit)}</b>
                {product && summary && (summary.status === 'unknown' ? ' · A conferir' :
                  ' · Em casa ' + (summary.isEstimated ? '≈ ' : '') + formatQty(summary.estimatedAvailableStock, product.unit))}
                {member && ' · ' + member.name}
              </p>
              {product && <BrandSummary product={product} />}
              {product && <button type="button" className="text-xs py-2 underline" onClick={() => {
                const brand = window.prompt('Marca comprada', item.brand ?? product.brand ?? '');
                if (brand !== null) void edit(item, { brand: brand.trim() });
              }}>Marca · {item.brand ?? product.brand ?? 'Informar'}</button>}
            </div>
          </div>
          {active ? <>
            <MarketPrice item={item} product={product} report={report} />
            <div className="flex flex-wrap gap-x-3 gap-y-1 items-center text-xs">
              <strong>{cost === null ? 'Sem preço' : (item.isPriceConfirmed ? 'Total ' : 'Estimativa ') + formatBRL(cost)}</strong>
              {tier !== 'none' && <PriceTierText tier={tier} />}
              {analytics?.cheapLimit != null && <span>Alvo até {formatUnitPriceBRL(analytics.cheapLimit, analytics.normalizedUnit)}</span>}
            </div>
            <div className="flex items-center justify-between gap-2">
              <button type="button" className="flex-1 min-h-11 rounded-xl text-sm font-bold flex items-center justify-center gap-2 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                onClick={() => setComparing(item)}><Scale size={17} /> Qual eu levo?</button>
              <button type="button" aria-label={'Marcar ' + name + ' em falta'} className={secondaryButton}
                onClick={() => edit(item, { unavailable: true, checked: false }, true)}><Ban size={17} /> Em falta</button>
            </div>
          </> : <div className="flex items-center justify-between gap-3 text-sm">
            <span>{item.deferred ? 'Adiado para a próxima compra' : 'Em falta'}</span>
            <button type="button" className={secondaryButton} onClick={() => edit(item, { deferred: false, unavailable: false })}>Retomar</button>
          </div>}
        </article>;
      })}
    </section>)}
    <div className="fixed bottom-0 pb-safe lg:bottom-4 z-30 left-0 lg:left-60 right-0 px-4 pointer-events-none">
      <div className="max-w-lg mx-auto pointer-events-auto space-y-2">
        {change && <div className="text-sm rounded-xl bg-slate-900 text-white shadow-lg flex justify-between items-center py-1 px-3 gap-2">
          <span>{change.after.deferred ? 'Adiado para a próxima' : change.after.unavailable ? 'Em falta' : 'Carrinho atualizado'}</span>
          <button type="button" className="inline-flex items-center gap-1.5 font-bold min-h-10" onClick={undo}><Undo2 size={16} /> Desfazer</button>
          <button type="button" aria-label="Fechar aviso" className="text-lg p-1.5" onClick={() => setChange(undefined)}>×</button>
        </div>}
        <button type="button" disabled={!bought.length || saving} className={primaryButton}
          onClick={() => { setFinishModalOpen(true); setCheckoutError(''); }}>
          Ir ao caixa · {bought.length} {bought.length === 1 ? 'item' : 'itens'}
          {checkedTotal > 0 && (' · ' + (pendingPrices ? '≈ ' : '') + formatBRL(checkedTotal / 100))}
        </button>
      </div>
    </div>

    <ModalShell open={Boolean(comparing)} title={'Qual eu levo? · ' + (comparingLine?.name ?? 'Item')} onClose={() => setComparing(undefined)}>
      {comparing && comparingLine ? <OfferPlanner
        key={comparing.id} draftKey={prefix + 'offers:' + comparing.id + ':' + (selectedMarketId || marketName)}
        product={comparingLine.product} item={comparing}
        summary={comparingLine.summary} analytics={comparingLine.analytics}
        initialDays={days} onDaysChange={setHorizon}
        checkedElsewhere={otherCheckedQuantity(comparing, items)} inMarket
        onApply={async selection => {
          const result = await saveChoice(listId, comparing, comparingLine.product, selection, true);
          setChange(result);
          setComparing(undefined);
        }} /> : <p>Este item saiu da lista.</p>}
    </ModalShell>

    <ModalShell open={showDefer} title="O que posso adiar?" onClose={() => setShowDefer(false)}>
      <div className="space-y-4 text-sm">
        <p className="font-bold">{remaining < 0 ? 'Faltam ' + formatBRL(-remaining / 100) + ' para caber no orçamento.' : 'A previsão cabe no orçamento.'}</p>
        <label className="flex items-center gap-3 justify-between">Dias até a próxima compra
          <input type="number" min={1} max={365} value={days || ''} className="w-20 min-h-11 rounded-lg px-2 bg-slate-100 dark:bg-slate-800"
            onChange={e => setHorizon(Math.max(0, Math.min(365, Math.trunc(Number(e.target.value)))))} />
        </label>
        <p className="text-xs leading-relaxed">Só entram itens que devem durar até a próxima ida. Favoritos ficam protegidos. {unknown > 0 && unknown + ' sem preço. Adiá-los não altera a previsão.'}</p>
        {candidates.length === 0 && <p>Nenhum item com saldo e prazo suficientes para adiar.</p>}
        {candidates.map(({ item, name, cost, summary }) => <div key={item.id} className="flex justify-between gap-3 items-center border-t border-slate-200 dark:border-slate-700 pt-3">
          <div>
            <b>{name}</b>
            <p className="text-xs">Dura cerca de {Math.floor(summary!.daysRemaining!)} dias · {cost ? (item.isPriceConfirmed ? '' : 'Est. ') + formatBRL(cost) : 'Sem preço'}</p>
            {item.checked && <p className="text-xs">Devolva o item à prateleira se adiar.</p>}
          </div>
          <button className={secondaryButton} type="button" onClick={async () => {
            await edit(item, { checked: false, unavailable: false, deferred: true }, true);
            setShowDefer(false);
          }}>Adiar</button>
        </div>)}
      </div>
    </ModalShell>

    <ModalShell open={finishModalOpen} title="Finalizar compras" onClose={() => { if (!saving) setFinishModalOpen(false); }}
      footer={<button type="button" className={primaryButton} onClick={finish} disabled={saving || !bought.length || invalidTotal}>
        {saving ? 'Salvando…' : 'Confirmar e atualizar estoque'}
      </button>}>
      <div className="space-y-4 text-sm">
        <p><strong>{marketName}</strong> · {bought.length} no carrinho · {bought.filter(l => l.product).length} vinculados ao estoque.</p>
        <p>Subtotal confirmado de <strong>{confirmed || !pendingPrices ? formatBRL(confirmed / 100) : 'valor pendente'}</strong>.</p>
        <label className="block font-medium">Total pago no caixa (opcional)
          <input type="text" inputMode="decimal" value={checkout} className={input + ' mt-1.5'}
            placeholder="R$ 0,00" disabled={saving} onChange={e => {
              setCheckout(e.target.value);
              writeDraft(prefix + 'total', e.target.value);
            }} />
        </label>
        {invalidTotal && <p role="alert" className="text-rose-700 dark:text-rose-300">Informe um total positivo ou deixe em branco.</p>}
        {totalInput !== undefined && !invalidTotal && (cents(totalInput) < confirmed || (!pendingPrices && cents(totalInput) !== confirmed)) &&
          <p className="text-amber-700 dark:text-amber-300">O caixa difere dos valores confirmados. O gasto usará o total informado.</p>}
        {pendingPrices > 0 && <p className="p-3 rounded-xl bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {pendingPrices} com preço pendente. {totalInput === undefined ? 'Sem o valor do caixa, o total ficará pendente. ' : ''}
          Confira depois com o cupom desta compra. Estimativas ficam fora do histórico de preços.
        </p>}
        {lines.some(l => !l.item.checked && !l.item.deferred) && <label className="flex gap-2.5 items-center">
          <input type="checkbox" className="accent-emerald-600 w-5 h-5" checked={keepUnavailable}
            onChange={e => setKeepUnavailable(e.target.checked)} disabled={saving} />
          Manter itens não comprados ou em falta na lista
        </label>}
        {lines.some(l => l.item.deferred) && <p>Os itens adiados ficam para a próxima compra.</p>}
        {checkoutError && <p className="text-rose-700 dark:text-rose-300" role="alert">{checkoutError}</p>}
      </div>
    </ModalShell>
  </div>;
}
