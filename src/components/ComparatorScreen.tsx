import {
  AlertCircle,
  CheckCircle2,
  History,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { addToShoppingList } from '../db/database.ts';
import {
  formatBRL,
  formatNumberBR,
  formatPercentBR,
  formatUnitPriceBRL,
  parseNumberBR,
} from '../lib/format.ts';
import {
  comparePrices,
  getUnitFamily,
  REFERENCE_UNITS_BY_FAMILY,
  UNIT_LIST,
  type ReferenceUnit,
} from '../lib/units.ts';
import type { Product, UnitCode } from '../types/domain.ts';

interface OptionRow {
  id: string;
  label: string;
  name: string;
  price: string;
  packs: string;
  size: string;
  unit: UnitCode;
}

const LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

function createDefaultRows(unit: UnitCode = 'g'): OptionRow[] {
  return [
    { id: 'opt_a', label: 'A', name: '', price: '', packs: '1', size: '', unit },
    { id: 'opt_b', label: 'B', name: '', price: '', packs: '1', size: '', unit },
  ];
}

const PRESETS: Array<{ label: string; rows: OptionRow[]; refUnit?: ReferenceUnit }> = [
  {
    label: 'Muçarela',
    refUnit: 'kg',
    rows: [
      { id: 'opt_a', label: 'A', name: 'Muçarela 300 g', price: '10,00', packs: '1', size: '300', unit: 'g' },
      { id: 'opt_b', label: 'B', name: 'Muçarela 500 g', price: '12,00', packs: '1', size: '500', unit: 'g' },
    ],
  },
  {
    label: 'Papel higiênico',
    refUnit: 'm',
    rows: [
      { id: 'opt_a', label: 'A', name: '12 rolos × 30 m', price: '19,90', packs: '12', size: '30', unit: 'm' },
      { id: 'opt_b', label: 'B', name: '16 rolos × 20 m', price: '18,90', packs: '16', size: '20', unit: 'm' },
    ],
  },
  {
    label: 'Fraldas',
    refUnit: 'un',
    rows: [
      { id: 'opt_a', label: 'A', name: 'Pacote 48 un', price: '59,90', packs: '1', size: '48', unit: 'un' },
      { id: 'opt_b', label: 'B', name: 'Pacote 72 un', price: '84,90', packs: '1', size: '72', unit: 'un' },
    ],
  },
  {
    label: 'Refrigerante',
    refUnit: 'L',
    rows: [
      { id: 'opt_a', label: 'A', name: '6 garrafas × 2 L', price: '54,00', packs: '6', size: '2', unit: 'L' },
      { id: 'opt_b', label: 'B', name: '4 garrafas × 2,5 L', price: '42,00', packs: '4', size: '2,5', unit: 'L' },
    ],
  },
];

export function ComparatorScreen({
  linkedProduct,
  activeListId,
  onClearLinkedProduct,
  onOpenProductHistory,
  onToast,
}: {
  linkedProduct: Product | null;
  activeListId: string;
  onClearLinkedProduct: () => void;
  onOpenProductHistory: (product: Product) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const [rows, setRows] = useState<OptionRow[]>(() => createDefaultRows('g'));
  const [refUnit, setRefUnit] = useState<ReferenceUnit | undefined>(undefined);
  const [showPacks, setShowPacks] = useState(false);

  useEffect(() => {
    if (!linkedProduct) return;
    setRows([
      {
        id: 'opt_a',
        label: 'A',
        name: linkedProduct.brand ? `${linkedProduct.name} ${linkedProduct.brand}` : linkedProduct.name,
        price: linkedProduct.lastPaidPrice
          ? String((linkedProduct.lastPaidPrice * (linkedProduct.packageSize || 1)).toFixed(2)).replace('.', ',')
          : '',
        packs: String(linkedProduct.unitsPerPackage || 1),
        size: String(linkedProduct.packageSize || 1).replace('.', ','),
        unit: linkedProduct.unit,
      },
      {
        id: 'opt_b',
        label: 'B',
        name: '',
        price: '',
        packs: '1',
        size: '',
        unit: linkedProduct.unit,
      },
    ]);
    setRefUnit(undefined);
    if ((linkedProduct.unitsPerPackage || 1) > 1) setShowPacks(true);
  }, [linkedProduct]);

  const parsedInputs = useMemo(
    () =>
      rows.map((r) => ({
        id: r.id,
        label: r.label,
        name: r.name,
        priceTotal: parseNumberBR(r.price),
        packCount: Math.max(1, parseNumberBR(r.packs) || 1),
        sizePerPack: parseNumberBR(r.size),
        unit: r.unit,
      })),
    [rows],
  );

  const comparison = useMemo(() => comparePrices(parsedInputs, refUnit), [parsedInputs, refUnit]);

  const availableRefUnits = useMemo(() => {
    const first = rows[0];
    if (!first) return [];
    return REFERENCE_UNITS_BY_FAMILY[getUnitFamily(first.unit)];
  }, [rows]);

  const winner = comparison.results.find((r) => r.isWinner);
  const worst = comparison.results[comparison.results.length - 1];

  const updateRow = (id: string, patch: Partial<OptionRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const addOption = () => {
    if (rows.length >= LABELS.length) return;
    const nextLabel = LABELS[rows.length];
    const baseUnit = rows[0]?.unit ?? 'g';
    setRows((prev) => [
      ...prev,
      { id: `opt_${nextLabel.toLowerCase()}_${Date.now()}`, label: nextLabel, name: '', price: '', packs: '1', size: '', unit: baseUnit },
    ]);
  };

  const removeOption = (id: string) => {
    if (rows.length <= 2) return;
    setRows((prev) => prev.filter((r) => r.id !== id).map((r, i) => ({ ...r, label: LABELS[i] })));
  };

  const handleClear = () => {
    setRows(createDefaultRows(rows[0]?.unit ?? 'g'));
    setRefUnit(undefined);
    onClearLinkedProduct();
  };

  const handleAddWinnerToCart = async () => {
    if (!winner) return;
    await addToShoppingList({
      listId: activeListId,
      product: linkedProduct ?? undefined,
      customName: linkedProduct
        ? undefined
        : winner.name?.trim() || `Produto ${winner.label} (${formatNumberBR(winner.sizePerPack)} ${winner.unit})`,
      quantity: winner.packCount > 1 ? winner.packCount : 1,
      unit: linkedProduct?.unit ?? 'un',
      estimatedUnitPrice: winner.priceTotal / (winner.packCount || 1),
      reason: `Vencedor no comparador (${formatUnitPriceBRL(winner.pricePerRefUnit, winner.refUnit)})`,
    });
    onToast(`Opção ${winner.label} adicionada à lista de compras.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Comparador de preços
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Descubra em segundos qual embalagem compensa mais — funciona 100% sem internet.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPacks((v) => !v)}
            className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {showPacks ? 'Ocultar fardos/rolos' : 'Múltiplas embalagens'}
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Limpar
          </button>
        </div>
      </div>

      {/* Quick examples */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
          Exemplos:
        </span>
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setRows(p.rows.map((r) => ({ ...r })));
              setRefUnit(p.refUnit);
              if (p.rows.some((r) => r.packs !== '1')) setShowPacks(true);
            }}
            className="min-h-[36px] shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300 transition-colors cursor-pointer"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Linked product bar */}
      {linkedProduct && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          <span>
            Comparando para <strong>{linkedProduct.name}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenProductHistory(linkedProduct)}
              className="inline-flex items-center gap-1 font-semibold underline cursor-pointer"
            >
              <History className="w-3.5 h-3.5" /> Ver histórico
            </button>
            <button
              type="button"
              onClick={onClearLinkedProduct}
              className="text-emerald-700/80 dark:text-emerald-400 cursor-pointer"
            >
              Desvincular
            </button>
          </div>
        </div>
      )}

      {/* Inputs grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rows.map((row) => {
          const res = comparison.results.find((r) => r.id === row.id);
          const isBest = Boolean(res?.isWinner && !comparison.isTie);
          return (
            <div
              key={row.id}
              className={`rounded-2xl p-4 border transition-colors bg-white dark:bg-slate-900 ${
                isBest
                  ? 'border-emerald-500 ring-1 ring-emerald-500/30'
                  : 'border-slate-200/80 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold shrink-0 ${
                      isBest
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {row.label}
                  </span>
                  <input
                    type="text"
                    value={row.name}
                    onChange={(e) => updateRow(row.id, { name: e.target.value })}
                    placeholder={`Opção ${row.label} (opcional)`}
                    className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
                {rows.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeOption(row.id)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remover opção"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Preço total (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={row.price}
                    onChange={(e) => updateRow(row.id, { price: e.target.value })}
                    placeholder="0,00"
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 text-base font-mono font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {showPacks ? 'Tam. de cada emb.' : 'Peso / qtd.'}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={row.size}
                    onChange={(e) => updateRow(row.id, { size: e.target.value })}
                    placeholder="Ex.: 500"
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 text-base font-mono font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className={`mt-3 grid gap-3 ${showPacks ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {showPacks && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Qtd. embalagens / rolos
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={row.packs}
                      onChange={(e) => updateRow(row.id, { packs: e.target.value })}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Unidade
                  </label>
                  <select
                    value={row.unit}
                    onChange={(e) => updateRow(row.id, { unit: e.target.value as UnitCode })}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {UNIT_LIST.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {res && (
                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm">
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatUnitPriceBRL(res.pricePerRefUnit, res.refUnit)}
                  </span>
                  {isBest ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" /> Melhor opção
                    </span>
                  ) : comparison.isTie ? (
                    <span className="text-xs font-semibold text-sky-700 dark:text-sky-400">Empate</span>
                  ) : (
                    <span className="text-xs font-medium text-rose-700 dark:text-rose-400 tabular-nums">
                      +{formatPercentBR(res.percentMoreExpensive, 1)} mais caro
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add option + reference unit selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={addOption}
          disabled={rows.length >= LABELS.length}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400 disabled:opacity-40 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Adicionar opção
        </button>

        {availableRefUnits.length > 1 && (
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            {availableRefUnits.map((ru) => {
              const active = (comparison.refUnit ?? availableRefUnits[0]) === ru;
              return (
                <button
                  key={ru}
                  type="button"
                  onClick={() => setRefUnit(ru)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  por {ru}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Error for incompatible units */}
      {!comparison.compatible && comparison.error && (
        <div className="flex items-start gap-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-900/50">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <p>{comparison.error}</p>
        </div>
      )}

      {/* Results Summary */}
      {comparison.compatible && comparison.results.length >= 2 && winner && (
        <div className="rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                {comparison.isTie ? 'Preços equivalentes' : `Opção ${winner.label} vence`}
              </p>
              <h2 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
                {comparison.isTie
                  ? 'Empate técnico — mesmo custo unitário.'
                  : `${winner.name || `Produto ${winner.label}`} é ${formatPercentBR(comparison.headlinePercentDiff, 1)} mais barato por ${comparison.refUnit}.`}
              </h2>
              {!comparison.isTie && worst && (
                <p className="mt-1 text-sm text-slate-700 dark:text-slate-300 tabular-nums">
                  Economia de {formatUnitPriceBRL(comparison.headlineSavingsPerRef, comparison.refUnit!)} ·
                  Economia proporcional de {formatBRL(winner.proportionalSavingsVsWorst)} na embalagem vencedora.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleAddWinnerToCart}
              className="min-h-[46px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <ShoppingCart className="w-4 h-4" /> Adicionar vencedor à lista
            </button>
          </div>

          {/* Ranking table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-emerald-900/40 divide-y divide-slate-100 dark:divide-slate-800">
            {comparison.results.map((item) => (
              <div key={item.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {item.rank}º · Opção {item.label}
                    {item.name ? ` — ${item.name}` : ''}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBRL(item.priceTotal)} por {item.packCount > 1 ? `${formatNumberBR(item.packCount)} × ` : ''}
                    {formatNumberBR(item.sizePerPack)} {item.unit}
                  </p>
                </div>
                <div className="sm:text-right">
                  <p className="font-mono font-bold tabular-nums text-sm text-slate-900 dark:text-slate-100">
                    {formatUnitPriceBRL(item.pricePerRefUnit, item.refUnit)}
                  </p>
                  {!item.isWinner && !comparison.isTie && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      Precisaria custar <strong>{formatBRL(item.breakEvenPrice)}</strong> para empatar
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
