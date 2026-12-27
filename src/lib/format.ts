/**
 * Brazilian Portuguese formatting and parsing utilities.
 */

export function formatBRL(value: number | undefined | null, decimals = 2): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return 'R$ —';
  }
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/**
 * Adaptive currency precision for very small unit prices (e.g. R$ 0,0553/m or R$ 1,248/un).
 */
export function formatUnitPriceBRL(value: number | undefined | null, unitLabel: string): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '—';
  }
  let decimals = 2;
  if (value > 0 && value < 0.2) decimals = 4;
  else if (value > 0 && value < 2 && Math.abs(value * 100 - Math.round(value * 100)) > 0.05) decimals = 3;
  return `${formatBRL(value, decimals)}/${unitLabel}`;
}

export function formatNumberBR(value: number | undefined | null, maxDecimals = 2): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

export function formatPercentBR(value: number | undefined | null, decimals = 0): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  return `${new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value)}%`;
}

/**
 * Parses Brazilian or international decimal strings:
 * "12,50" -> 12.5, "1.234,56" -> 1234.56, "12.5" -> 12.5
 */
export function parseNumberBR(input: string | number | undefined | null): number {
  if (typeof input === 'number') return Number.isFinite(input) ? input : 0;
  if (!input) return 0;
  const cleaned = input.trim().replace(/[R$\s]/g, '');
  if (!cleaned) return 0;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

export function formatDateBR(isoOrDate: string | Date | undefined | null): string {
  if (!isoOrDate) return '—';
  if (typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
    const [y, m, d] = isoOrDate.split('-');
    return `${d}/${m}/${y}`;
  }
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '—';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

export function formatDateTimeBR(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDateBR(d)} às ${hh}:${mm}`;
}

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function currentMonthKey(): string {
  return todayISO().slice(0, 7);
}

export function monthLabelBR(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const idx = Number(m) - 1;
  return `${names[idx] ?? m}/${y?.slice(2) ?? ''}`;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(fromIso.length === 10 ? `${fromIso}T12:00:00` : fromIso);
  const b = new Date(toIso.length === 10 ? `${toIso}T12:00:00` : toIso);
  return (b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24);
}

export function formatQty(value: number, unit: string): string {
  if (unit === 'g' && Math.abs(value) >= 1000) {
    return `${formatNumberBR(value / 1000, 2)} kg`;
  }
  if (unit === 'ml' && Math.abs(value) >= 1000) {
    return `${formatNumberBR(value / 1000, 2)} L`;
  }
  return `${formatNumberBR(value, 2)} ${unit}`;
}

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
