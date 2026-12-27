import {
  Check,
  Copy,
  ListPlus,
  MessageSquareText,
  Minus,
  Plus,
  Share2,
  ShoppingCart,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { addToShoppingList, db } from '../db/database.ts';
import {
  formatShoppingListAsText,
  generateSmartListSuggestions,
  parseWhatsappList,
  type SmartSuggestionItem,
} from '../lib/calculations.ts';
import { createId, formatBRL, formatQty, parseNumberBR } from '../lib/format.ts';
import { UNIT_LIST } from '../lib/units.ts';
import type {
  AppSettings,
  Category,
  FamilyMember,
  ListStrategy,
  Product,
  ShoppingList,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  UnitCode,
} from '../types/domain.ts';
import { ProductThumbnail } from './CategoryVisuals.tsx';
import { EmptyState, ModalShell } from './UIComponents.tsx';

export function ShoppingListScreen({
  lists,
  activeListId,
  items,
  products,
  categories,
  familyMembers,
  batches,
  movements,
  settings,
  onStartShoppingMode,
  onSelectList,
  onToast,
}: {
  lists: ShoppingList[];
  activeListId: string;
  items: ShoppingListItem[];
  products: Product[];
  categories: Category[];
  familyMembers: FamilyMember[];
  batches: StockBatch[];
  movements: StockMovement[];
  settings: AppSettings;
  onStartShoppingMode: () => void;
  onSelectList: (listId: string) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [smartModalOpen, setSmartModalOpen] = useState(false);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [newListModalOpen, setNewListModalOpen] = useState(false);

  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState('1');
  const [newItemUnit, setNewItemUnit] = useState<UnitCode>('un');
  const [newItemCatId, setNewItemCatId] = useState('cat_mercearia');
  const [newItemMemberId, setNewItemMemberId] = useState('');
  const [memberFilter, setMemberFilter] = useState('all');

  const [strategy, setStrategy] = useState<ListStrategy>('ideal');
  const [periodDays, setPeriodDays] = useState(15);
  const [suggestions, setSuggestions] = useState<SmartSuggestionItem[]>([]);

  const [whatsappText, setWhatsappText] = useState('');
  const [newListName, setNewListName] = useState('');

  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0];

  const listItems = useMemo(
    () =>
      items
        .filter((i) => i.listId === activeListId)
        .filter((i) => memberFilter === 'all' || i.assignedMemberId === memberFilter),
    [items, activeListId, memberFilter],
  );

  const totalEstimate = useMemo(
    () =>
      listItems.reduce((s, i) => {
        const unitP = i.isPriceConfirmed && i.unitPrice ? i.unitPrice : i.estimatedUnitPrice ?? 0;
        return s + unitP * i.quantity;
      }, 0),
    [listItems],
  );

  const groupedByCategory = useMemo(() => {
    const map = new Map<string, ShoppingListItem[]>();
    for (const item of listItems) {
      const arr = map.get(item.categoryId) ?? [];
      arr.push(item);
      map.set(item.categoryId, arr);
    }
    const catMap = new Map(categories.map((c) => [c.id, c]));
    return [...map.entries()]
      .sort((a, b) => (catMap.get(a[0])?.aisleOrder ?? 99) - (catMap.get(b[0])?.aisleOrder ?? 99))
      .map(([catId, groupItems]) => ({
        category: catMap.get(catId),
        items: groupItems,
      }));
  }, [listItems, categories]);

  const handleOpenSmartModal = () => {
    const existingIds = new Set(items.filter((i) => i.listId === activeListId && i.productId).map((i) => i.productId!));
    const gen = generateSmartListSuggestions(strategy, periodDays, products, batches, movements, settings, existingIds);
    setSuggestions(gen);
    setSmartModalOpen(true);
  };

  const regenerateSuggestions = (nextStrategy: ListStrategy, nextDays: number) => {
    setStrategy(nextStrategy);
    setPeriodDays(nextDays);
    const existingIds = new Set(items.filter((i) => i.listId === activeListId && i.productId).map((i) => i.productId!));
    setSuggestions(generateSmartListSuggestions(nextStrategy, nextDays, products, batches, movements, settings, existingIds));
  };

  const handleConfirmSmartSuggestions = async () => {
    const chosen = suggestions.filter((s) => s.selected && s.suggestedQty > 0);
    for (const s of chosen) {
      await addToShoppingList({
        listId: activeListId,
        product: s.product,
        quantity: s.suggestedQty,
        reason: s.reason,
      });
    }
    setSmartModalOpen(false);
    onToast(`${chosen.length} item(ns) adicionados à lista.`);
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim()) return;
    const matched = products.find((p) => p.name.toLowerCase() === newItemName.trim().toLowerCase());
    await addToShoppingList({
      listId: activeListId,
      product: matched,
      customName: matched ? undefined : newItemName.trim(),
      categoryId: matched?.categoryId ?? newItemCatId,
      quantity: Math.max(0.01, parseNumberBR(newItemQty) || 1),
      unit: matched?.unit ?? newItemUnit,
      assignedMemberId: newItemMemberId || undefined,
    });
    setNewItemName('');
    setNewItemQty('1');
    setAddModalOpen(false);
    onToast('Item adicionado à lista.');
  };

  const handleImportWhatsapp = async () => {
    const parsed = parseWhatsappList(whatsappText, products);
    if (parsed.length === 0) {
      onToast('Cole pelo menos uma linha com itens para importar.', 'warning');
      return;
    }
    for (const p of parsed) {
      const linked = p.matchedProductId ? products.find((x) => x.id === p.matchedProductId) : undefined;
      await addToShoppingList({
        listId: activeListId,
        product: linked,
        customName: linked ? undefined : p.name,
        quantity: p.quantity,
        unit: p.unit,
      });
    }
    setWhatsappText('');
    setWhatsappModalOpen(false);
    onToast(`${parsed.length} item(ns) interpretados e adicionados.`);
  };

  const handleShareList = async () => {
    const text = formatShoppingListAsText(activeList?.name ?? 'Lista da casa', listItems, products, categories);
    if (navigator.share) {
      try {
        await navigator.share({ title: activeList?.name ?? 'Lista Compra Certa', text });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      onToast('Lista copiada para compartilhar no WhatsApp!');
    } catch {
      onToast('Não foi possível copiar automaticamente.', 'warning');
    }
  };

  const handleDuplicateList = async () => {
    if (!activeList) return;
    const now = new Date().toISOString();
    const copyId = createId('list');
    await db.shoppingLists.put({
      id: copyId,
      name: `${activeList.name} (cópia)`,
      createdAt: now,
      updatedAt: now,
      status: 'active',
      strategy: activeList.strategy,
    });
    const srcItems = items.filter((i) => i.listId === activeList.id);
    for (const i of srcItems) {
      await db.shoppingListItems.put({
        ...i,
        id: createId('litem'),
        listId: copyId,
        checked: false,
        unavailable: false,
        isPriceConfirmed: false,
        addedAt: now,
      });
    }
    onSelectList(copyId);
    onToast('Lista duplicada!');
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    const now = new Date().toISOString();
    const id = createId('list');
    await db.shoppingLists.put({
      id,
      name: newListName.trim(),
      createdAt: now,
      updatedAt: now,
      status: 'active',
      strategy: 'manual',
    });
    setNewListName('');
    setNewListModalOpen(false);
    onSelectList(id);
    onToast('Nova lista criada.');
  };

  const adjustQty = async (item: ShoppingListItem, delta: number) => {
    const next = Math.max(0.5, Number((item.quantity + delta).toFixed(2)));
    await db.shoppingListItems.update(item.id, { quantity: next });
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Lista de compras
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {listItems.length} item(ns) · Estimativa: {formatBRL(totalEstimate)}
          </p>
        </div>
        <button
          type="button"
          onClick={onStartShoppingMode}
          disabled={listItems.length === 0}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
        >
          <ShoppingCart className="w-4 h-4" /> Modo mercado
        </button>
      </div>

      {/* Multiple lists bar */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {lists.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => onSelectList(l.id)}
            className={`min-h-[38px] shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
              l.id === activeListId
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {l.name}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setNewListModalOpen(true)}
          className="min-h-[38px] shrink-0 inline-flex items-center gap-1 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Nova lista
        </button>
      </div>

      {/* Actions row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <button
          type="button"
          onClick={handleOpenSmartModal}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 text-xs font-semibold px-3 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" /> Lista inteligente
        </button>
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 px-3 cursor-pointer"
        >
          <ListPlus className="w-4 h-4" /> Adicionar item
        </button>
        <button
          type="button"
          onClick={() => setWhatsappModalOpen(true)}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 px-3 cursor-pointer"
        >
          <MessageSquareText className="w-4 h-4" /> Colar WhatsApp
        </button>
        <button
          type="button"
          onClick={handleDuplicateList}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 px-3 cursor-pointer"
        >
          <Copy className="w-4 h-4" /> Duplicar
        </button>
        <button
          type="button"
          onClick={handleShareList}
          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 px-3 cursor-pointer col-span-2 sm:col-span-1"
        >
          <Share2 className="w-4 h-4" /> Compartilhar
        </button>
      </div>

      {/* Family member split filter */}
      {familyMembers.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="text-xs text-slate-500">Responsável:</span>
          <button
            type="button"
            onClick={() => setMemberFilter('all')}
            className={`min-h-[32px] rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
              memberFilter === 'all' ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Todos
          </button>
          {familyMembers.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMemberFilter(m.id)}
              className={`min-h-[32px] rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
                memberFilter === m.id ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {m.name}
            </button>
          ))}
        </div>
      )}

      {/* List content */}
      {listItems.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title="Sua lista está vazia"
          description="Gere uma lista inteligente baseada no seu estoque, cole um texto do WhatsApp ou adicione itens manualmente."
          actionLabel="Gerar lista inteligente"
          onAction={handleOpenSmartModal}
          secondaryActionLabel="Adicionar item"
          onSecondaryAction={() => setAddModalOpen(true)}
        />
      ) : (
        <div className="space-y-4">
          {groupedByCategory.map(({ category, items: gItems }) => (
            <section
              key={category?.id ?? 'outros'}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden"
            >
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {category?.name ?? 'Outros'}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">{gItems.length}</span>
              </div>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {gItems.map((item) => {
                  const p = item.productId ? products.find((x) => x.id === item.productId) : undefined;
                  const estTotal = (item.estimatedUnitPrice ?? 0) * item.quantity;
                  return (
                    <li key={item.id} className="p-3 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => db.shoppingListItems.update(item.id, { checked: !item.checked })}
                        className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          item.checked
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                        aria-label="Marcar item"
                      >
                        {item.checked && <Check className="w-4 h-4" />}
                      </button>

                      <ProductThumbnail
                        name={p?.name ?? item.customName ?? 'Item'}
                        imageDataUrl={p?.imageDataUrl}
                        iconKey={category?.iconKey}
                        size="sm"
                      />

                      <div className="flex-1 min-w-0">
                        <p
                          className={`text-sm font-semibold truncate ${
                            item.checked
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {p?.name ?? item.customName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {item.reason || (estTotal > 0 ? `Est. ${formatBRL(estTotal)}` : 'Sem preço estimado')}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustQty(item, -1)}
                          className="h-9 w-9 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                          aria-label="Diminuir quantidade"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="min-w-[44px] text-center text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatQty(item.quantity, item.unit)}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustQty(item, 1)}
                          className="h-9 w-9 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                          aria-label="Aumentar quantidade"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => db.shoppingListItems.delete(item.id)}
                          className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                          aria-label="Remover item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {/* Manual add modal */}
      <ModalShell
        open={addModalOpen}
        title="Adicionar item à lista"
        onClose={() => setAddModalOpen(false)}
        footer={
          <button
            type="submit"
            form="add-list-item-form"
            className="w-full min-h-[46px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            Adicionar
          </button>
        }
      >
        <form id="add-list-item-form" onSubmit={handleAddManual} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Produto
            </label>
            <input
              list="known-products-list"
              type="text"
              required
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder="Digite ou escolha da despensa"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
            />
            <datalist id="known-products-list">
              {products.map((p) => (
                <option key={p.id} value={p.name} />
              ))}
            </datalist>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Quantidade
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={newItemQty}
                onChange={(e) => setNewItemQty(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Unidade
              </label>
              <select
                value={newItemUnit}
                onChange={(e) => setNewItemUnit(e.target.value as UnitCode)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
              >
                {UNIT_LIST.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Categoria
            </label>
            <select
              value={newItemCatId}
              onChange={(e) => setNewItemCatId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {familyMembers.length > 1 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Atribuir a
              </label>
              <select
                value={newItemMemberId}
                onChange={(e) => setNewItemMemberId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
              >
                <option value="">Qualquer pessoa</option>
                {familyMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </form>
      </ModalShell>

      {/* Smart list generator modal */}
      <ModalShell
        open={smartModalOpen}
        title="Gerar lista inteligente"
        onClose={() => setSmartModalOpen(false)}
        maxWidth="max-w-xl"
        footer={
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
              Total est.: {formatBRL(suggestions.filter((s) => s.selected).reduce((acc, s) => acc + s.estimatedCost, 0))}
            </span>
            <button
              type="button"
              onClick={handleConfirmSmartSuggestions}
              disabled={suggestions.filter((s) => s.selected).length === 0}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
            >
              Incluir selecionados ({suggestions.filter((s) => s.selected).length})
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'ideal' as const, label: 'Repor ideal' },
              { id: 'low' as const, label: 'Só em falta' },
              { id: 'period' as const, label: 'Por período' },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => regenerateSuggestions(s.id, periodDays)}
                className={`min-h-[42px] rounded-xl text-xs font-semibold cursor-pointer ${
                  strategy === s.id
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {strategy === 'period' && (
            <div className="flex items-center gap-2">
              {[7, 15, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => regenerateSuggestions('period', d)}
                  className={`min-h-[36px] flex-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    periodDays === d
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {d} dias
                </button>
              ))}
            </div>
          )}

          {suggestions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhuma sugestão pendente para esta estratégia. Todos os produtos estão abastecidos ou já na lista.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {suggestions.map((s, idx) => (
                <li key={s.product.id} className="py-3 flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={s.selected}
                    onChange={() =>
                      setSuggestions((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, selected: !x.selected } : x)),
                      )
                    }
                    className="mt-1 w-4 h-4 accent-emerald-600 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {s.product.name} · {formatQty(s.suggestedQty, s.unit)}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{s.reason}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {s.estimatedCost > 0 ? formatBRL(s.estimatedCost) : '—'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </ModalShell>

      {/* WhatsApp parser modal */}
      <ModalShell
        open={whatsappModalOpen}
        title="Colar lista do WhatsApp"
        onClose={() => setWhatsappModalOpen(false)}
        footer={
          <button
            type="button"
            onClick={handleImportWhatsapp}
            className="w-full min-h-[46px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            Interpretar e adicionar itens
          </button>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Cole uma mensagem com emojis, traços ou quantidades. Exemplo:
            <br />
            <code>- 12L leite integral</code> · <code>Arroz 5kg</code> · <code>3 pacotes café</code>
          </p>
          <textarea
            rows={7}
            value={whatsappText}
            onChange={(e) => setWhatsappText(e.target.value)}
            placeholder="Cole aqui a lista recebida..."
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      </ModalShell>

      {/* New list modal */}
      <ModalShell
        open={newListModalOpen}
        title="Nova lista de compras"
        onClose={() => setNewListModalOpen(false)}
        footer={
          <button
            type="submit"
            form="new-list-form"
            className="w-full min-h-[46px] rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
          >
            Criar lista
          </button>
        }
      >
        <form id="new-list-form" onSubmit={handleCreateList}>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Nome da lista
          </label>
          <input
            type="text"
            required
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="Ex.: Compra do mês, Feira, Churrasco..."
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
          />
        </form>
      </ModalShell>
    </div>
  );
}
