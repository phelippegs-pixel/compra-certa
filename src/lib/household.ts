/** These are the only tables replicated. Local pairing keys, replay state and device
 * preferences are deliberately excluded from the wire format. */
export const sharedTables = [
  'familyMembers', 'categories', 'storageLocations', 'supermarkets', 'products',
  'stockBatches', 'stockMovements', 'pantryAudits', 'shoppingLists', 'shoppingListItems',
  'purchases', 'purchaseItems', 'priceRecords', 'receipts', 'receiptAliases',
  'monthlyBudgets', 'settings',
] as const;

export type SharedTable = typeof sharedTables[number];
export type Row = Record<string, unknown>;
export type Snapshot = Record<SharedTable, Row[]>;
export type Revision = { revision: number; data: Snapshot };
export interface HouseholdState {
  id: 'main';
  code: string;
  revision: number;
  base: Snapshot;
  lastSyncAt: string;
  beforeJoining?: Snapshot;
}

export const rowKey = (table: SharedTable, row: Row) =>
  String(table === 'monthlyBudgets' ? row.monthKey : row.id);

export function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false;
  const data = value as Snapshot;
  if (Object.keys(data).length !== sharedTables.length) return false;
  for (const table of sharedTables) {
    const rows = data[table];
    if (!Array.isArray(rows)) return false;
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
      const key = table === 'monthlyBudgets' ? row.monthKey : row.id;
      if (typeof key !== 'string' || !key || seen.has(key)) return false;
      seen.add(key);
    }
  }
  return data.settings.length === 1 && data.settings[0].id === 'main';
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const x = a as Row, y = b as Row;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every(k => Object.hasOwn(y, k) && same(x[k], y[k]));
}

const labels: Record<SharedTable, string> = {
  familyMembers: 'Integrante', categories: 'Categoria', storageLocations: 'Local',
  supermarkets: 'Mercado', products: 'Estoque', stockBatches: 'Lote',
  stockMovements: 'Movimentação', pantryAudits: 'Conferência', shoppingLists: 'Lista',
  shoppingListItems: 'Item da lista', purchases: 'Compra', purchaseItems: 'Item da compra',
  priceRecords: 'Preço', receipts: 'Cupom', receiptAliases: 'Produto do cupom',
  monthlyBudgets: 'Orçamento', settings: 'Preferências da casa',
};

export type Resolution = 'local' | 'remote';

const lineStatus = (item: Row) => item.checked ? 'no carrinho' : item.unavailable ? 'em falta'
  : item.deferred ? 'adiado' : 'pendente';
const statusFields = ['checked', 'unavailable', 'deferred'];

/** Three-way merge including deletions. Related purchases must never be split
 * between two versions after a concurrent checkout of the same cart. */
export function mergeHousehold(base: Snapshot, local: Snapshot, remote: Snapshot, prefer?: Resolution) {
  const conflicts = new Set<string>();
  const data = {} as Snapshot;
  const past = new Map(base.purchases.map(p => [p.id, p]));
  const changedPurchases = (s: Snapshot) => s.purchases.filter(p => !same(past.get(p.id), p));
  const remotePurchases = changedPurchases(remote);
  const simultaneousCheckout = changedPurchases(local).some(a => remotePurchases.some(b =>
    a.id === b.id ? !same(a, b) || Boolean(a.receiptId && !past.get(a.id)?.receiptId) :
      (a.accessKey && a.accessKey === b.accessKey) || (a.receiptId && a.receiptId === b.receiptId) ||
      (!past.has(a.id) && !past.has(b.id) && a.listId && a.listId === b.listId && a.purchaseDate === b.purchaseDate)));
  const changedStock = (s: Snapshot) => {
    const old = new Set(base.stockMovements.map(m => m.id));
    return s.stockMovements.filter(m => !old.has(m.id));
  };
  const remoteMovements = changedStock(remote);
  const simultaneousStock = changedStock(local).some(a => remoteMovements.some(b =>
    a.id !== b.id && a.productId === b.productId));
  // Never silently double stock or money. Resolve a divergent set of financial
  // records as a single snapshot, keeping the other version available for export.
  if (simultaneousCheckout || simultaneousStock) {
    return { data: prefer === 'remote' ? remote : local,
      conflicts: [simultaneousCheckout ? 'Compras simultâneas' : 'Movimentações no mesmo produto'], whole: true };
  }

  for (const table of sharedTables) {
    const index = (s: Snapshot) => new Map(s[table].map(r => [rowKey(table, r), r]));
    const left = index(local), right = index(remote), previous = index(base);
    const keys = new Set([...left.keys(), ...right.keys()]);
    const rows: Row[] = [];
    for (const key of [...keys].sort()) {
      const a = left.get(key), b = right.get(key), old = previous.get(key);
      let row: Row | undefined;
      if (same(a, b) || same(b, old)) row = a;
      else if (same(a, old)) row = b;
      else {
        const item = a ?? b ?? old!;
        const name = item.name || item.customName || item.supermarketName || item.monthKey ||
          local.products.find(p => p.id === item.productId)?.name || '';
        const flag = (extra = '') => {
          const describe = (r?: Row) => !r ? 'removido' : String(r.quantity) + ' ' + r.unit;
          const detail = table === 'shoppingListItems' && a?.quantity !== b?.quantity
            ? ' (aqui ' + describe(a) + ', na casa ' + describe(b) + ')' : '';
          conflicts.add((labels[table] + ' ' + String(name)).trim() + detail + extra);
        };
        if (table === 'monthlyBudgets' && !old && a && b && a.amount === b.amount) {
          // Both devices initialized the same month while offline.
          row = String(a.updatedAt) > String(b.updatedAt) ? a : b;
        } else if (!a || !b || !old) {
          flag();
          row = prefer === 'remote' ? b : a;
        } else {
          const merged = new Map<string, unknown>();
          if (table === 'shoppingListItems') {
            // A line can only be in one state, even when the two edits flip different flags.
            const here = lineStatus(a), there = lineStatus(b), before = lineStatus(old);
            const clash = here !== there && here !== before && there !== before;
            if (clash) flag(' (aqui ' + here + ', na casa ' + there + ')');
            const chosen = here === before || (clash && prefer === 'remote') ? b : a;
            for (const key of statusFields) if (chosen[key] !== undefined) merged.set(key, chosen[key]);
          }
          for (const prop of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(old)])) {
            if (table === 'shoppingListItems' && statusFields.includes(prop)) continue;
            let value = a[prop];
            if (same(a[prop], old[prop])) value = b[prop];
            else if (!same(b[prop], old[prop]) && !same(a[prop], b[prop])) {
              if (prop === 'updatedAt' || prop === 'lastUpdatedAt') {
                value = String(a[prop]) > String(b[prop]) ? a[prop] : b[prop];
              } else {
                flag();
                if (prefer === 'remote') value = b[prop];
              }
            }
            if (value !== undefined) merged.set(prop, value);
          }
          row = Object.fromEntries(merged);
        }
      }
      if (row) rows.push(row);
    }
    if (table === 'shoppingListItems') {
      // Two offline restocks may allocate different IDs for the same pending line.
      // Keep a single line, never sum the two quantities without a decision.
      const pending = new Map<string, Row>();
      const omit = new Set<Row>();
      for (const row of rows) {
        const id = String(row.id);
        if (previous.has(id) || !row.productId || row.checked || row.unavailable || row.deferred) continue;
        const key = JSON.stringify([row.listId, row.productId]);
        const other = pending.get(key);
        if (other && left.has(id) !== left.has(String(other.id)) && right.has(id) !== right.has(String(other.id))) {
          const [a, b] = left.has(id) ? [row, other] : [other, row];
          const comparable = ({ id, addedAt, ...rest }: Row) => rest;
          const equal = same(comparable(a), comparable(b));
          if (!equal) {
            const name = local.products.find(p => p.id === a.productId)?.name ?? 'Produto';
            conflicts.add(String(name) + ' incluído pelos dois (aqui ' + a.quantity + ' ' + a.unit +
              ', na casa ' + b.quantity + ' ' + b.unit + ')');
          }
          omit.add(equal || prefer === 'remote' ? a : b);
        } else pending.set(key, row);
      }
      data[table] = rows.filter(row => !omit.has(row));
    } else data[table] = rows;
  }
  return { data, conflicts: [...conflicts], whole: false };
}
