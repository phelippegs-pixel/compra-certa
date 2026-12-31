import Dexie, { type Table } from 'dexie';
import { createId, currentMonthKey, normalizeText, todayISO } from '../lib/format.ts';
import { convertQuantity, defaultReferenceUnit, normalizeUnitPrice } from '../lib/units.ts';
import { computeProductSummary } from '../lib/calculations.ts';
import { same, type HouseholdState } from '../lib/household.ts';
export { finalizeShoppingSession } from './checkout.ts';
import type {
  AppSettings,
  Category,
  FamilyMember,
  MonthlyBudget,
  MovementType,
  PantryAudit,
  PendingSyncOp,
  PriceRecord,
  Product,
  Purchase,
  PurchaseItem,
  ReceiptAlias,
  ReceiptRecord,
  ShoppingList,
  ShoppingListItem,
  StockBatch,
  StockMovement,
  StorageLocation,
  Supermarket,
  UnitCode,
} from '../types/domain.ts';

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'cat_hortifruti', name: 'Hortifruti', iconKey: 'carrot', sortOrder: 1, aisleOrder: 1, isDefault: true },
  { id: 'cat_acougue', name: 'Açougue', iconKey: 'beef', sortOrder: 2, aisleOrder: 2, isDefault: true },
  { id: 'cat_frios', name: 'Frios e laticínios', iconKey: 'milk', sortOrder: 3, aisleOrder: 3, isDefault: true },
  { id: 'cat_padaria', name: 'Padaria', iconKey: 'croissant', sortOrder: 4, aisleOrder: 4, isDefault: true },
  { id: 'cat_mercearia', name: 'Mercearia', iconKey: 'package', sortOrder: 5, aisleOrder: 5, isDefault: true },
  { id: 'cat_bebidas', name: 'Bebidas', iconKey: 'cup-soda', sortOrder: 6, aisleOrder: 6, isDefault: true },
  { id: 'cat_congelados', name: 'Congelados', iconKey: 'snowflake', sortOrder: 7, aisleOrder: 7, isDefault: true },
  { id: 'cat_limpeza', name: 'Limpeza', iconKey: 'spray-can', sortOrder: 8, aisleOrder: 8, isDefault: true },
  { id: 'cat_higiene', name: 'Higiene pessoal', iconKey: 'sparkles', sortOrder: 9, aisleOrder: 9, isDefault: true },
  { id: 'cat_bebe', name: 'Bebê', iconKey: 'baby', sortOrder: 10, aisleOrder: 10, isDefault: true },
  { id: 'cat_utilidades', name: 'Utilidades domésticas', iconKey: 'home', sortOrder: 11, aisleOrder: 11, isDefault: true },
  { id: 'cat_outros', name: 'Outros', iconKey: 'box', sortOrder: 12, aisleOrder: 12, isDefault: true },
];

export const DEFAULT_LOCATIONS: StorageLocation[] = [
  { id: 'loc_geladeira', name: 'Geladeira', iconKey: 'refrigerator', sortOrder: 1, isDefault: true },
  { id: 'loc_freezer', name: 'Freezer', iconKey: 'snowflake', sortOrder: 2, isDefault: true },
  { id: 'loc_armario', name: 'Armário da cozinha', iconKey: 'utensils', sortOrder: 3, isDefault: true },
  { id: 'loc_despensa', name: 'Despensa', iconKey: 'archive', sortOrder: 4, isDefault: true },
  { id: 'loc_servico', name: 'Área de serviço', iconKey: 'shirt', sortOrder: 5, isDefault: true },
  { id: 'loc_banheiro', name: 'Banheiro', iconKey: 'bath', sortOrder: 6, isDefault: true },
  { id: 'loc_bebe', name: 'Produtos do bebê', iconKey: 'baby', sortOrder: 7, isDefault: true },
  { id: 'loc_outros', name: 'Outros', iconKey: 'box', sortOrder: 8, isDefault: true },
];

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'main',
  greetingName: 'Família',
  theme: 'light',
  defaultBudget: 1800,
  stockGreenThreshold: 40,
  stockYellowThreshold: 15,
  priceCheapPct: 10,
  priceExpensivePct: 10,
  safetyStockDays: 3,
  expiryWarningDays: [30, 15, 7, 3],
  pantryViewMode: 'cards',
  pantryGroupBy: 'none',
  demoModeActive: false,
  cloudSyncEnabled: false,
};

export class CompraCertaDB extends Dexie {
  familyMembers!: Table<FamilyMember, string>;
  categories!: Table<Category, string>;
  storageLocations!: Table<StorageLocation, string>;
  supermarkets!: Table<Supermarket, string>;
  products!: Table<Product, string>;
  stockBatches!: Table<StockBatch, string>;
  stockMovements!: Table<StockMovement, string>;
  pantryAudits!: Table<PantryAudit, string>;
  shoppingLists!: Table<ShoppingList, string>;
  shoppingListItems!: Table<ShoppingListItem, string>;
  purchases!: Table<Purchase, string>;
  purchaseItems!: Table<PurchaseItem, string>;
  priceRecords!: Table<PriceRecord, string>;
  receipts!: Table<ReceiptRecord, string>;
  receiptAliases!: Table<ReceiptAlias, string>;
  monthlyBudgets!: Table<MonthlyBudget, string>;
  settings!: Table<AppSettings, string>;
  pendingSyncOps!: Table<PendingSyncOp, string>;
  household!: Table<HouseholdState, string>;

  constructor() {
    super('CompraCertaDB');
    this.version(1).stores({
      familyMembers: 'id, role',
      categories: 'id, sortOrder, aisleOrder',
      storageLocations: 'id, sortOrder',
      supermarkets: 'id, name',
      products: 'id, categoryId, locationId, barcode, groupKey, name, isFavorite, isDemo',
      stockBatches: 'id, productId, expiryDate, isDemo',
      stockMovements: 'id, idempotencyKey, productId, timestamp, type, isDemo',
      pantryAudits: 'id, locationId, status, startedAt',
      shoppingLists: 'id, status, createdAt, isDemo',
      shoppingListItems: 'id, listId, productId, categoryId, checked, assignedMemberId, isDemo',
      purchases: 'id, idempotencyKey, supermarketId, purchaseDate, accessKey, isDemo',
      purchaseItems: 'id, purchaseId, productId, categoryId, isDemo',
      priceRecords: 'id, idempotencyKey, productId, supermarketId, date, sourceType, isDemo',
      receipts: 'id, accessKey, status, createdAt, isDemo',
      receiptAliases: 'id, rawNameNormalized, productId',
      monthlyBudgets: 'monthKey',
      settings: 'id',
      pendingSyncOps: 'id, idempotencyKey, entity, status, createdAt',
    });
    // Local pairing and last common revision never leave this device in a backup.
    this.version(2).stores({ household: 'id' });
  }
}

export const db = new CompraCertaDB();

let initPromise: Promise<void> | null = null;

export function ensureDbInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const catCount = await db.categories.count();
      if (catCount === 0) {
        await db.categories.bulkPut(DEFAULT_CATEGORIES);
      }
      const locCount = await db.storageLocations.count();
      if (locCount === 0) {
        await db.storageLocations.bulkPut(DEFAULT_LOCATIONS);
      }
      const settings = await db.settings.get('main');
      if (!settings) {
        await db.settings.put(DEFAULT_SETTINGS);
      }
      const memberCount = await db.familyMembers.count();
      if (memberCount === 0) {
        await db.familyMembers.put({
          id: 'member_owner',
          name: 'Eu',
          role: 'owner',
          color: '#059669',
          createdAt: new Date().toISOString(),
        });
      }
      const listCount = await db.shoppingLists.count();
      if (listCount === 0) {
        const listId = 'list_principal';
        const now = new Date().toISOString();
        await db.shoppingLists.put({
          id: listId,
          name: 'Lista da casa',
          createdAt: now,
          updatedAt: now,
          status: 'active',
          strategy: 'manual',
        });
        await db.settings.update('main', { activeListId: listId });
      }
      const monthKey = currentMonthKey();
      const budget = await db.monthlyBudgets.get(monthKey);
      if (!budget) {
        await db.monthlyBudgets.put({
          monthKey,
          amount: settings?.defaultBudget ?? DEFAULT_SETTINGS.defaultBudget,
          updatedAt: new Date().toISOString(),
        });
      }
      const currentSettings = await db.settings.get('main');
      if (!currentSettings?.cestaBasicaSeeded) {
        const { registerCestaBasica } = await import('./cestaBasica.ts');
        await registerCestaBasica();
      }
    })();
  }
  return initPromise;
}

export async function queueSyncOp(
  entity: string,
  entityId: string,
  operation: 'create' | 'update' | 'delete',
  payload?: unknown,
): Promise<void> {
  const idempotencyKey = `${entity}:${entityId}:${operation}:${Date.now()}`;
  await db.pendingSyncOps.put({
    id: createId('sync'),
    idempotencyKey,
    entity,
    entityId,
    operation,
    payload,
    createdAt: new Date().toISOString(),
    status: 'pending',
  });
}

/**
 * Records a stock movement atomically and updates product stock + confidence + optional weighted avg cost.
 */
type MovementParams = {
  stockLink?: string;
  productId: string;
  quantityDelta: number;
  type: MovementType;
  source: string;
  unitPrice?: number;
  notes?: string;
  responsibleMemberId?: string;
  expiryDate?: string;
  setAbsoluteStock?: number;
  idempotencyKey?: string;
  markChecked?: boolean;
  reversesId?: string;
};

/** A product form can remain open across a remote checkout or a deletion. */
export async function saveProductEdit(before: Product, edited: Product, stock: number): Promise<Product | null> {
  return db.transaction('rw', [db.products, db.stockMovements, db.stockBatches, db.pendingSyncOps], async () => {
    const current = await db.products.get(before.id);
    if (!current || !same(current, before)) return null;
    await db.products.put({ ...edited, id: before.id, currentStock: current.currentStock });
    if (Math.abs(stock - current.currentStock) > 0.0001) {
      await applyMovement({
        productId: before.id, quantityDelta: stock - current.currentStock, setAbsoluteStock: stock,
        type: 'correction', source: 'Edição do produto', markChecked: true,
      });
    }
    await queueSyncOp('product', before.id, 'update', { name: edited.name });
    return (await db.products.get(before.id))!;
  });
}

export async function recordStockMovement(params: MovementParams): Promise<StockMovement | null> {
  return db.transaction('rw', [db.products, db.stockMovements, db.stockBatches, db.pendingSyncOps],
    () => applyMovement(params));
}

async function applyMovement(params: MovementParams): Promise<StockMovement | null> {
  const product = await db.products.get(params.productId);
  if (product?.mergedIntoId) throw new Error('Este cadastro foi unificado. Abra o produto principal.');
  if (!product) return null;

  if (params.idempotencyKey) {
    const existing = await db.stockMovements
      .where('idempotencyKey')
      .equals(params.idempotencyKey)
      .first();
    if (existing) return existing;
  }

  let prev = Math.max(0, product.currentStock);
  // Fix the predicted balance once, before applying an incoming delivery or a delta.
  // Keep this separate from the purchase to preserve its paid quantity and audit trail.
  if (params.setAbsoluteStock === undefined && product.controlMethod === 'auto' &&
      product.monitoringEnabled && ['purchase', 'correction', 'consumption'].includes(params.type)) {
    const [batches, movements] = await Promise.all([
      db.stockBatches.where('productId').equals(product.id).toArray(),
      db.stockMovements.where('productId').equals(product.id).toArray(),
    ]);
    const summary = computeProductSummary(product, batches, movements, DEFAULT_SETTINGS);
    const balance = Number((summary.estimatedAvailableStock + summary.expiredStock).toFixed(4));
    if (balance < prev) {
      await applyMovement({ productId: product.id, setAbsoluteStock: balance, quantityDelta: balance - prev,
        type: 'correction', source: 'Consumo estimado até a movimentação', markChecked: true });
      prev = balance;
    }
  }
  const next =
    params.setAbsoluteStock !== undefined
      ? Math.max(0, Number(params.setAbsoluteStock.toFixed(4)))
      : Math.max(0, Number((prev + params.quantityDelta).toFixed(4)));
  const delta = Number((next - prev).toFixed(4));
  const now = new Date().toISOString();

  // Weighted average cost update on purchases with real price
  let newAverageCost = product.averageCost ?? 0;
  if (params.type === 'purchase' && delta > 0 && params.unitPrice && params.unitPrice > 0) {
    const prevValue = prev * (product.averageCost || product.lastPaidPrice || 0);
    const addedValue = delta * params.unitPrice;
    newAverageCost = (prevValue + addedValue) / (prev + delta);
  }

  const mov: StockMovement = {
    id: createId('mov'),
    idempotencyKey: params.idempotencyKey ?? createId('idem_mov'),
    productId: product.id,
    timestamp: now,
    quantityDelta: delta,
    unit: product.unit,
    type: params.type,
    source: params.source,
    responsibleMemberId: params.responsibleMemberId,
    previousStock: prev,
    newStock: next,
    unitPrice: params.unitPrice,
    totalValue: params.unitPrice ? Math.abs(delta) * params.unitPrice : undefined,
    notes: params.notes,
    reversesId: params.reversesId,
    stockLink: params.stockLink,
  };

  await db.transaction('rw', [db.products, db.stockMovements, db.stockBatches, db.pendingSyncOps], async () => {
    await db.stockMovements.put(mov);

    const updates: Partial<Product> = {
      currentStock: next,
      lastUpdatedAt: now,
      averageCost: newAverageCost > 0 ? newAverageCost : product.averageCost,
    };

    if (params.markChecked || params.type === 'correction' || params.type === 'initial') {
      updates.lastCheckedDate = now;
      updates.stockConfidence = 'confirmed';
    }
    if (params.type === 'purchase') {
      updates.lastPurchaseDate = todayISO();
      if (params.unitPrice && params.unitPrice > 0) {
        updates.lastPaidPrice = params.unitPrice;
      }
      updates.stockConfidence = 'confirmed';
      updates.lastCheckedDate = now;
    }
    if (params.expiryDate) {
      updates.expiryDate = params.expiryDate;
    }
    if (product.controlMethod === 'percentage' && product.packageSize > 0) {
      const packs = Number((next / product.packageSize).toFixed(8));
      updates.closedPackagesCount = Math.floor(packs);
      updates.percentageLevel = Math.round((packs - updates.closedPackagesCount) * 100);
    }

    await db.products.update(product.id, updates);

    if (delta > 0 && params.expiryDate) {
      await db.stockBatches.put({
        id: createId('batch'),
        productId: product.id,
        quantity: delta,
        expiryDate: params.expiryDate,
        unitCost: params.unitPrice ?? product.lastPaidPrice,
        createdAt: now,
      });
    } else if (delta < 0) {
      // FEFO: consume earliest expiring batches first
      const batches = await db.stockBatches.where('productId').equals(product.id).toArray();
      batches.sort((a, b) => (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31'));
      let toDeduct = Math.abs(delta);
      for (const batch of batches) {
        if (toDeduct <= 0) break;
        if (['correction', 'consumption'].includes(params.type) && batch.expiryDate && batch.expiryDate < todayISO()) continue;
        if (batch.quantity <= toDeduct) {
          toDeduct -= batch.quantity;
          await db.stockBatches.delete(batch.id);
        } else {
          await db.stockBatches.update(batch.id, { quantity: Number((batch.quantity - toDeduct).toFixed(4)) });
          toDeduct = 0;
        }
      }
    }

    await queueSyncOp('product', product.id, 'update', { currentStock: next, lastUpdatedAt: now });
  });

  return mov;
}

/** Reverses a recent stock movement cleanly while preserving full audit trail. */
export async function reverseStockMovement(movementId: string): Promise<boolean> {
  const original = await db.stockMovements.get(movementId);
  if (!original || original.stockLink || original.reversedById || original.type === 'reversal') return false;
  const product = await db.products.get(original.productId);
  if (!product) return false;

  const reversal = await recordStockMovement({
    productId: original.productId,
    quantityDelta: -original.quantityDelta,
    type: 'reversal',
    source: 'Estorno manual',
    notes: `Estorno da movimentação de ${original.source}`,
    reversesId: original.id,
  });

  if (reversal) {
    await db.stockMovements.update(original.id, { reversedById: reversal.id });
    return true;
  }
  return false;
}

/**
 * Adds a real or observed price record normalized to kg/L/m/un.
 */
export async function addPriceRecord(params: {
  productId: string;
  supermarketId?: string;
  supermarketName: string;
  brand?: string;
  date?: string;
  pricePaid: number;
  packageSize: number;
  unitsPerPackage?: number;
  unit: UnitCode;
  sourceType: 'paid' | 'observed' | 'receipt';
  purchaseId?: string;
  idempotencyKey?: string;
}): Promise<PriceRecord | null> {
  if (params.pricePaid <= 0 || params.packageSize <= 0) return null;

  if (params.idempotencyKey) {
    const existing = await db.priceRecords.where('idempotencyKey').equals(params.idempotencyKey).first();
    if (existing) return existing;
  }

  const refUnit = defaultReferenceUnit(params.unit);
  const norm = normalizeUnitPrice(
    params.pricePaid,
    params.unitsPerPackage ?? 1,
    params.packageSize,
    params.unit,
    refUnit,
  );

  const rec: PriceRecord = {
    id: createId('price'),
    idempotencyKey: params.idempotencyKey ?? createId('idem_price'),
    productId: params.productId,
    supermarketId: params.supermarketId,
    supermarketName: params.supermarketName || 'Não informado',
    brand: params.brand,
    date: params.date ?? todayISO(),
    pricePaid: params.pricePaid,
    packageSize: params.packageSize,
    unitsPerPackage: params.unitsPerPackage ?? 1,
    unit: params.unit,
    normalizedPrice: norm.pricePerRefUnit,
    normalizedUnit: norm.refUnit,
    sourceType: params.sourceType,
    purchaseId: params.purchaseId,
    createdAt: new Date().toISOString(),
  };

  await db.priceRecords.put(rec);
  if (params.sourceType === 'paid' || params.sourceType === 'receipt') {
    const product = params.sourceType === 'paid' && !params.purchaseId
      ? await db.products.get(params.productId)
      : undefined;
    const paidPerStockUnit = product
      ? params.pricePaid / convertQuantity(params.packageSize * (params.unitsPerPackage ?? 1), params.unit, product.unit)
      : undefined;
    await db.products.update(params.productId, {
      lastNormalizedPrice: norm.pricePerRefUnit,
      lastSupermarketId: params.supermarketId,
      ...(paidPerStockUnit && Number.isFinite(paidPerStockUnit) && paidPerStockUnit > 0
        ? { lastPaidPrice: paidPerStockUnit }
        : {}),
    });
  }
  await queueSyncOp('priceRecord', rec.id, 'create', rec);
  return rec;
}

/**
 * Adds a product or custom item to a shopping list without duplicating existing entries.
 */
type AddItemParams = {
  listId: string;
  product?: Product;
  customName?: string;
  categoryId?: string;
  quantity: number;
  unit?: UnitCode;
  estimatedUnitPrice?: number;
  reason?: string;
  assignedMemberId?: string;
};

export async function addToShoppingList(params: AddItemParams): Promise<ShoppingListItem> {
  return db.transaction('rw', [db.shoppingListItems, db.shoppingLists, db.pendingSyncOps], () => insertItem(params));
}

async function insertItem(params: AddItemParams): Promise<ShoppingListItem> {
  const unit = params.product?.unit ?? params.unit ?? 'un';
  const quantity = Number(convertQuantity(params.quantity, params.unit ?? unit, unit).toFixed(6));
  if (quantity <= 0) throw new Error('Informe uma quantidade positiva.');
  if (params.product) {
    const existing = await db.shoppingListItems
      .where('listId')
      .equals(params.listId)
      .filter((i) => i.productId === params.product!.id && !i.checked)
      .first();
    if (existing) {
      const next = {
        ...existing, quantity: Number((convertQuantity(existing.quantity, existing.unit, unit) + quantity).toFixed(6)),
        unit, deferred: false, unavailable: false,
        assignedMemberId: params.assignedMemberId || existing.assignedMemberId,
      };
      await db.shoppingListItems.put(next);
      return next;
    }
  }

  const item: ShoppingListItem = {
    id: createId('litem'),
    listId: params.listId,
    productId: params.product?.id,
    customName: params.product ? undefined : params.customName?.trim(),
    categoryId: params.product?.categoryId ?? params.categoryId ?? 'cat_outros',
    quantity,
    unit,
    checked: false,
    unavailable: false,
    isPriceConfirmed: false,
    estimatedUnitPrice:
      params.estimatedUnitPrice !== undefined ? params.estimatedUnitPrice * params.quantity / quantity :
        params.product?.lastPaidPrice ?? params.product?.averageCost,
    reason: params.reason,
    assignedMemberId: params.assignedMemberId,
    addedAt: new Date().toISOString(),
  };

  await db.shoppingListItems.put(item);
  await db.shoppingLists.update(params.listId, { updatedAt: new Date().toISOString() });
  await queueSyncOp('shoppingListItem', item.id, 'create', item);
  return item;
}


/** Saves an abbreviation mapping learned from a fiscal receipt. */
export async function rememberReceiptAlias(rawName: string, productId: string): Promise<void> {
  const norm = normalizeText(rawName);
  if (!norm) return;
  await db.receiptAliases.put({
    id: `alias_${norm}`,
    rawNameNormalized: norm,
    rawNameExample: rawName,
    productId,
    updatedAt: new Date().toISOString(),
  });
}

/** Checks if a receipt with the same access key was already imported (prevents duplicate imports). */
export async function isReceiptAlreadyImported(accessKey?: string): Promise<boolean> {
  if (!accessKey || accessKey.trim().length < 10) return false;
  const clean = accessKey.replace(/\D/g, '');
  if (clean.length < 10) return false;
  const found = await db.purchases.where('accessKey').equals(clean).first();
  return Boolean(found);
}

/** Export complete JSON backup of local database. */
export async function exportDatabaseJSON(): Promise<string> {
  const payload = {
    app: 'Compra Certa',
    exportedAt: new Date().toISOString(),
    version: 1,
    data: {
      familyMembers: await db.familyMembers.toArray(),
      categories: await db.categories.toArray(),
      storageLocations: await db.storageLocations.toArray(),
      supermarkets: await db.supermarkets.toArray(),
      products: await db.products.toArray(),
      stockBatches: await db.stockBatches.toArray(),
      stockMovements: await db.stockMovements.toArray(),
      shoppingLists: await db.shoppingLists.toArray(),
      shoppingListItems: await db.shoppingListItems.toArray(),
      purchases: await db.purchases.toArray(),
      purchaseItems: await db.purchaseItems.toArray(),
      priceRecords: await db.priceRecords.toArray(),
      receiptAliases: await db.receiptAliases.toArray(),
      receipts: await db.receipts.toArray(),
      pantryAudits: await db.pantryAudits.toArray(),
      monthlyBudgets: await db.monthlyBudgets.toArray(),
      settings: await db.settings.toArray(),
    },
  };
  return JSON.stringify(payload, null, 2);
}

/** Export products & inventory summary as Brazilian semicolon-separated CSV. */
export async function exportProductsCSV(): Promise<string> {
  const products = await db.products.toArray();
  const categories = new Map((await db.categories.toArray()).map((c) => [c.id, c.name]));
  const locations = new Map((await db.storageLocations.toArray()).map((l) => [l.id, l.name]));
  const header = ['Nome', 'Marca', 'Categoria', 'Local', 'Estoque', 'Unidade', 'Minimo', 'Ideal', 'Ultimo Preco', 'Validade'];
  const rows = products.map((p) =>
    [
      p.name,
      p.brand || '',
      categories.get(p.categoryId) || '',
      locations.get(p.locationId) || '',
      String(p.currentStock).replace('.', ','),
      p.unit,
      String(p.minStock).replace('.', ','),
      String(p.idealStock).replace('.', ','),
      p.lastPaidPrice ? String(p.lastPaidPrice.toFixed(2)).replace('.', ',') : '',
      p.expiryDate || '',
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(';'),
  );
  return '\uFEFF' + [header.join(';'), ...rows].join('\n');
}

export async function importDatabaseJSON(rawJson: string): Promise<{ importedProducts: number }> {
  const parsed = JSON.parse(rawJson);
  const d = parsed?.data;
  if (!d || typeof d !== 'object') {
    throw new Error('Arquivo de backup inválido.');
  }
  await db.transaction('rw', db.tables, async () => {
    const putAll = async <T>(table: Table<T, string>, rows?: T[]) => {
      if (Array.isArray(rows) && rows.length > 0) {
        await table.bulkPut(rows);
      }
    };
    await putAll(db.familyMembers, d.familyMembers);
    await putAll(db.categories, d.categories);
    await putAll(db.storageLocations, d.storageLocations);
    await putAll(db.supermarkets, d.supermarkets);
    await putAll(db.products, d.products);
    await putAll(db.stockBatches, d.stockBatches);
    await putAll(db.stockMovements, d.stockMovements);
    await putAll(db.shoppingLists, d.shoppingLists);
    await putAll(db.shoppingListItems, d.shoppingListItems);
    await putAll(db.purchases, d.purchases);
    await putAll(db.purchaseItems, d.purchaseItems);
    await putAll(db.priceRecords, d.priceRecords);
    await putAll(db.receiptAliases, d.receiptAliases);
    await putAll(db.receipts, d.receipts);
    await putAll(db.pantryAudits, d.pantryAudits);
    await putAll(db.monthlyBudgets, d.monthlyBudgets);
    await putAll(db.settings, d.settings);
  });
  return { importedProducts: Array.isArray(d.products) ? d.products.length : 0 };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function getStorageEstimate(): Promise<{ usageBytes: number; quotaBytes: number; persisted: boolean }> {
  let usageBytes = 0;
  let quotaBytes = 0;
  let persisted = false;
  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    } catch {
      // ignore
    }
    try {
      persisted = (await navigator.storage.persisted?.()) ?? false;
    } catch {
      // ignore
    }
  }
  return { usageBytes, quotaBytes, persisted };
}

export async function clearDemoDataOnly(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await db.products.filter((p) => Boolean(p.isDemo)).delete();
    await db.stockBatches.filter((b) => Boolean(b.isDemo)).delete();
    await db.stockMovements.filter((m) => Boolean(m.isDemo)).delete();
    await db.shoppingListItems.filter((i) => Boolean(i.isDemo)).delete();
    await db.purchases.filter((p) => Boolean(p.isDemo)).delete();
    await db.purchaseItems.filter((i) => Boolean(i.isDemo)).delete();
    await db.priceRecords.filter((r) => Boolean(r.isDemo)).delete();
    await db.supermarkets.filter((s) => s.id.startsWith('demo_')).delete();
    await db.settings.update('main', { demoModeActive: false });
  });
}

export async function clearAllLocalData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
    }
  });
  initPromise = null;
  await ensureDbInitialized();
}
