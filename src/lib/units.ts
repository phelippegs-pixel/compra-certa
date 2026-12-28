import type { UnitCode, UnitFamily } from '../types/domain.ts';

export interface UnitMeta {
  code: UnitCode;
  label: string;
  shortLabel: string;
  family: UnitFamily;
  /** Factor to convert to the canonical base unit of its family (g, ml, un, m). */
  toBase: number;
  defaultRefUnit: ReferenceUnit;
}

export type ReferenceUnit = 'kg' | '100 g' | 'L' | '100 ml' | 'un' | 'm';

export const UNIT_LIST: UnitMeta[] = [
  { code: 'g', label: 'Grama (g)', shortLabel: 'g', family: 'mass', toBase: 1, defaultRefUnit: 'kg' },
  { code: 'kg', label: 'Quilograma (kg)', shortLabel: 'kg', family: 'mass', toBase: 1000, defaultRefUnit: 'kg' },
  { code: 'ml', label: 'Mililitro (ml)', shortLabel: 'ml', family: 'volume', toBase: 1, defaultRefUnit: 'L' },
  { code: 'L', label: 'Litro (L)', shortLabel: 'L', family: 'volume', toBase: 1000, defaultRefUnit: 'L' },
  { code: 'un', label: 'Unidade (un)', shortLabel: 'un', family: 'count', toBase: 1, defaultRefUnit: 'un' },
  { code: 'dz', label: 'Dúzia (12 un)', shortLabel: 'dz', family: 'count', toBase: 12, defaultRefUnit: 'un' },
  { code: 'm', label: 'Metro (m)', shortLabel: 'm', family: 'length', toBase: 1, defaultRefUnit: 'm' },
  { code: 'cm', label: 'Centímetro (cm)', shortLabel: 'cm', family: 'length', toBase: 0.01, defaultRefUnit: 'm' },
  { code: 'rolo', label: 'Rolo (rolo)', shortLabel: 'rolo', family: 'count', toBase: 1, defaultRefUnit: 'un' },
];

export const UNIT_MAP: Record<UnitCode, UnitMeta> = UNIT_LIST.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<UnitCode, UnitMeta>,
);

export const FAMILY_BASE_MULTIPLIER: Record<ReferenceUnit, { family: UnitFamily; baseAmount: number; label: string }> = {
  kg: { family: 'mass', baseAmount: 1000, label: 'kg' },
  '100 g': { family: 'mass', baseAmount: 100, label: '100 g' },
  L: { family: 'volume', baseAmount: 1000, label: 'L' },
  '100 ml': { family: 'volume', baseAmount: 100, label: '100 ml' },
  un: { family: 'count', baseAmount: 1, label: 'un' },
  m: { family: 'length', baseAmount: 1, label: 'm' },
};

export const REFERENCE_UNITS_BY_FAMILY: Record<UnitFamily, ReferenceUnit[]> = {
  mass: ['kg', '100 g'],
  volume: ['L', '100 ml'],
  count: ['un'],
  length: ['m'],
};

export function getUnitFamily(unit: UnitCode): UnitFamily {
  return UNIT_MAP[unit]?.family ?? 'count';
}

export function convertToBase(amount: number, unit: UnitCode): number {
  return amount * (UNIT_MAP[unit]?.toBase ?? 1);
}

export function areUnitsCompatible(a: UnitCode, b: UnitCode): boolean {
  return Object.hasOwn(UNIT_MAP, a) && Object.hasOwn(UNIT_MAP, b) && getUnitFamily(a) === getUnitFamily(b);
}

/** Converte o conteúdo, preservando o preço total. Uma dúzia equivale a 12 unidades. */
export function convertQuantity(amount: number, from: UnitCode, to: UnitCode): number {
  if (!Number.isFinite(amount) || !areUnitsCompatible(from, to)) {
    throw new Error(`Não é possível converter ${from} para ${to}. Confira a unidade da embalagem.`);
  }
  return convertToBase(amount, from) / UNIT_MAP[to].toBase;
}

export function defaultReferenceUnit(unit: UnitCode): ReferenceUnit {
  return UNIT_MAP[unit]?.defaultRefUnit ?? 'un';
}

export function normalizeUnitPrice(
  priceTotal: number,
  packCount: number,
  sizePerPack: number,
  unit: UnitCode,
  referenceUnit?: ReferenceUnit,
): {
  totalBaseAmount: number;
  pricePerRefUnit: number;
  refUnit: ReferenceUnit;
  family: UnitFamily;
} {
  const family = getUnitFamily(unit);
  const chosenRef =
    referenceUnit && FAMILY_BASE_MULTIPLIER[referenceUnit].family === family
      ? referenceUnit
      : defaultReferenceUnit(unit);
  const safePacks = packCount > 0 ? packCount : 1;
  const totalBaseAmount = convertToBase(safePacks * sizePerPack, unit);
  const refMeta = FAMILY_BASE_MULTIPLIER[chosenRef];
  const pricePerRefUnit = totalBaseAmount > 0 ? (priceTotal / totalBaseAmount) * refMeta.baseAmount : 0;

  return {
    totalBaseAmount,
    pricePerRefUnit,
    refUnit: chosenRef,
    family,
  };
}

export interface ComparisonOptionInput {
  id: string;
  label: string;
  name?: string;
  priceTotal: number;
  packCount: number;
  sizePerPack: number;
  unit: UnitCode;
}

export interface ComparisonOptionResult extends ComparisonOptionInput {
  totalBaseAmount: number;
  pricePerRefUnit: number;
  refUnit: ReferenceUnit;
  rank: number;
  isWinner: boolean;
  isTie: boolean;
  percentMoreExpensive: number;
  percentCheaperThanWorst: number;
  diffPerRefUnit: number;
  /** How much this option saves proportionally compared to the worst or loses vs the winner */
  proportionalSavingsVsWorst: number;
  proportionalExtraVsBest: number;
  /** Exact total price this option would need to tie with the winner */
  breakEvenPrice: number;
}

export interface PriceComparisonResult {
  compatible: boolean;
  error?: string;
  refUnit?: ReferenceUnit;
  family?: UnitFamily;
  isTie: boolean;
  winnerIds: string[];
  results: ComparisonOptionResult[];
  /** Headline summary: e.g. best saves X% vs worst */
  headlinePercentDiff: number;
  headlineSavingsPerRef: number;
}

export function comparePrices(
  options: ComparisonOptionInput[],
  requestedRefUnit?: ReferenceUnit,
): PriceComparisonResult {
  const valid = options.filter((o) => o.priceTotal > 0 && o.sizePerPack > 0 && (o.packCount > 0 ? o.packCount : 1) > 0);

  if (valid.length < 2) {
    return {
      compatible: true,
      isTie: false,
      winnerIds: [],
      results: [],
      headlinePercentDiff: 0,
      headlineSavingsPerRef: 0,
    };
  }

  const baseFamily = getUnitFamily(valid[0].unit);
  const incompatible = valid.some((o) => getUnitFamily(o.unit) !== baseFamily);
  if (incompatible) {
    return {
      compatible: false,
      error:
        'Unidades incompatíveis selecionadas. Compare peso com peso (g/kg), volume com volume (ml/L), comprimento com comprimento (m/cm) ou quantidade com quantidade (un/dz/rolo).',
      isTie: false,
      winnerIds: [],
      results: [],
      headlinePercentDiff: 0,
      headlineSavingsPerRef: 0,
    };
  }

  const refUnit: ReferenceUnit =
    requestedRefUnit && FAMILY_BASE_MULTIPLIER[requestedRefUnit].family === baseFamily
      ? requestedRefUnit
      : defaultReferenceUnit(valid[0].unit);

  const normalized = valid.map((o) => {
    const norm = normalizeUnitPrice(o.priceTotal, o.packCount || 1, o.sizePerPack, o.unit, refUnit);
    return { ...o, ...norm };
  });

  const sorted = [...normalized].sort((a, b) => a.pricePerRefUnit - b.pricePerRefUnit);
  const bestPrice = sorted[0].pricePerRefUnit;
  const worstPrice = sorted[sorted.length - 1].pricePerRefUnit;
  const refMeta = FAMILY_BASE_MULTIPLIER[refUnit];

  // Tolerance for floating point ties (0.05% relative diff)
  const TIE_REL_EPS = 0.0005;
  const isClose = (a: number, b: number) =>
    b === 0 ? a === 0 : Math.abs(a - b) / Math.max(a, b) <= TIE_REL_EPS;

  const allTie = isClose(bestPrice, worstPrice);
  const winnerIds = sorted.filter((s) => isClose(s.pricePerRefUnit, bestPrice)).map((s) => s.id);

  // Assign ranks keeping ties equal
  let currentRank = 1;
  const rankMap = new Map<string, number>();
  sorted.forEach((item, idx) => {
    if (idx > 0 && !isClose(item.pricePerRefUnit, sorted[idx - 1].pricePerRefUnit)) {
      currentRank = idx + 1;
    }
    rankMap.set(item.id, currentRank);
  });

  const results: ComparisonOptionResult[] = normalized.map((item) => {
    const isWinner = winnerIds.includes(item.id);
    const diffPerRefUnit = item.pricePerRefUnit - bestPrice;
    const percentMoreExpensive = bestPrice > 0 ? ((item.pricePerRefUnit - bestPrice) / bestPrice) * 100 : 0;
    const percentCheaperThanWorst =
      worstPrice > 0 ? ((worstPrice - item.pricePerRefUnit) / worstPrice) * 100 : 0;
    const proportionalSavingsVsWorst =
      ((worstPrice - item.pricePerRefUnit) / refMeta.baseAmount) * item.totalBaseAmount;
    const proportionalExtraVsBest =
      ((item.pricePerRefUnit - bestPrice) / refMeta.baseAmount) * item.totalBaseAmount;
    const breakEvenPrice = (bestPrice / refMeta.baseAmount) * item.totalBaseAmount;

    return {
      ...item,
      rank: rankMap.get(item.id) ?? 1,
      isWinner,
      isTie: allTie || (isWinner && winnerIds.length > 1),
      percentMoreExpensive: Math.max(0, percentMoreExpensive),
      percentCheaperThanWorst: Math.max(0, percentCheaperThanWorst),
      diffPerRefUnit: Math.max(0, diffPerRefUnit),
      proportionalSavingsVsWorst: Math.max(0, proportionalSavingsVsWorst),
      proportionalExtraVsBest: Math.max(0, proportionalExtraVsBest),
      breakEvenPrice,
    };
  });

  const headlinePercentDiff = worstPrice > 0 ? ((worstPrice - bestPrice) / worstPrice) * 100 : 0;
  const headlineSavingsPerRef = Math.max(0, worstPrice - bestPrice);

  return {
    compatible: true,
    refUnit,
    family: baseFamily,
    isTie: allTie,
    winnerIds,
    results: results.sort((a, b) => a.rank - b.rank || a.pricePerRefUnit - b.pricePerRefUnit),
    headlinePercentDiff,
    headlineSavingsPerRef,
  };
}
