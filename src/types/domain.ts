export type UnitCode = 'g' | 'kg' | 'ml' | 'L' | 'un' | 'm' | 'cm' | 'rolo' | 'dz';

export type UnitFamily = 'mass' | 'volume' | 'count' | 'length';

export type StockControlMethod = 'auto' | 'manual' | 'percentage' | 'binary';

export type StockConfidence = 'confirmed' | 'estimated' | 'unknown';

export type ForecastConfidence = 'high' | 'medium' | 'low' | 'insufficient';

export type MovementType =
  | 'purchase'
  | 'consumption'
  | 'correction'
  | 'discard'
  | 'transfer'
  | 'initial'
  | 'reversal';

export type PriceSourceType = 'paid' | 'observed' | 'receipt';

export type ListStrategy = 'period' | 'ideal' | 'low';

export type PantryViewMode = 'cards' | 'list';

export type PantryGroupBy = 'none' | 'category' | 'location';

export type NavTab = 'home' | 'list' | 'compare' | 'pantry' | 'history';

export type SecondaryView =
  | 'settings'
  | 'audit'
  | 'receipt'
  | 'supermarket'
  | 'product_detail';

export interface FamilyMember {
  id: string;
  name: string;
  role: 'owner' | 'member';
  color: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  iconKey: string;
  sortOrder: number;
  aisleOrder: number;
  isDefault?: boolean;
}

export interface StorageLocation {
  id: string;
  name: string;
  iconKey: string;
  sortOrder: number;
  isDefault?: boolean;
}

export interface Supermarket {
  id: string;
  name: string;
  travelCost?: number;
  neighborhood?: string;
  cnpj?: string;
  notes?: string;
  createdAt: string;
}

export type BrandRating = 'favorite' | 'good' | 'regular' | 'bad' | 'never';
export interface BrandReview {
  brand: string;
  memberId: string;
  rating: BrandRating;
  note: string;
  premium: number;
}

export interface Product {
  mergedIntoId?: string;
  linkedBarcodes?: string[];
  brandReviews?: BrandReview[];
  id: string;
  groupKey?: string;
  name: string;
  categoryId: string;
  brand?: string;
  barcode?: string;
  imageDataUrl?: string;
  description?: string;
  packageSize: number;
  unit: UnitCode;
  unitsPerPackage: number;
  locationId: string;
  currentStock: number;
  minStock: number;
  idealStock: number;
  maxStock?: number;
  dailyConsumption?: number;
  monthlyConsumption?: number;
  controlMethod: StockControlMethod;
  stockConfidence: StockConfidence;
  lastPurchaseDate?: string;
  lastCheckedDate?: string;
  lastUpdatedAt: string;
  expiryDate?: string;
  lastPaidPrice?: number;
  lastNormalizedPrice?: number;
  averageCost?: number;
  lastSupermarketId?: string;
  isFavorite: boolean;
  autoReplenish: boolean;
  monitoringEnabled: boolean;
  percentageLevel?: number;
  closedPackagesCount?: number;
  isDemo?: boolean;
  createdAt: string;
}

export interface StockBatch {
  id: string;
  productId: string;
  quantity: number;
  expiryDate?: string;
  unitCost?: number;
  createdAt: string;
  notes?: string;
  isDemo?: boolean;
}

export interface StockMovement {
  stockLink?: string;
  id: string;
  idempotencyKey: string;
  productId: string;
  timestamp: string;
  quantityDelta: number;
  unit: UnitCode;
  type: MovementType;
  source: string;
  responsibleMemberId?: string;
  previousStock: number;
  newStock: number;
  unitPrice?: number;
  totalValue?: number;
  notes?: string;
  reversedById?: string;
  reversesId?: string;
  isDemo?: boolean;
}

export interface PantryAudit {
  id: string;
  locationId: string;
  startedAt: string;
  completedAt?: string;
  status: 'in_progress' | 'completed';
  currentIndex: number;
  productIds: string[];
  checkedCount: number;
  correctedCount: number;
  outOfStockCount: number;
  belowMinCount: number;
  estimatedRestockCost: number;
  results: Record<
    string,
    {
      action: 'ok' | 'more' | 'less' | 'empty' | 'skip';
      previousStock: number;
      newStock: number;
      addedToList?: boolean;
    }
  >;
}

export interface ShoppingList {
  customMarketName?: string;
  id: string;
  name: string;
  supermarketId?: string;
  createdAt: string;
  updatedAt: string;
  status: 'active' | 'shopping' | 'completed';
  strategy?: ListStrategy | 'manual' | 'whatsapp';
  notes?: string;
  isDemo?: boolean;
}

export interface ShoppingListItem {
  brand?: string;
  deferred?: boolean;
  id: string;
  listId: string;
  productId?: string;
  customName?: string;
  categoryId: string;
  quantity: number;
  unit: UnitCode;
  checked: boolean;
  unavailable: boolean;
  unitPrice?: number;
  isPriceConfirmed: boolean;
  estimatedUnitPrice?: number;
  reason?: string;
  assignedMemberId?: string;
  addedAt: string;
  isDemo?: boolean;
}

export interface Purchase {
  totalPending?: boolean;
  id: string;
  idempotencyKey: string;
  supermarketId?: string;
  supermarketName: string;
  purchaseDate: string;
  totalAmount: number;
  discountTotal: number;
  itemCount: number;
  source: 'shopping_mode' | 'receipt' | 'manual';
  listId?: string;
  receiptId?: string;
  accessKey?: string;
  notes?: string;
  isDemo?: boolean;
  createdAt: string;
}

export interface PurchaseItem {
  brand?: string;
  pricePending?: boolean;
  id: string;
  purchaseId: string;
  productId?: string;
  productName: string;
  categoryId: string;
  quantity: number;
  unit: UnitCode;
  packageSize?: number;
  unitPrice: number;
  discount: number;
  totalPrice: number;
  normalizedPrice?: number;
  normalizedUnit?: string;
  isDemo?: boolean;
}

export interface PriceRecord {
  id: string;
  idempotencyKey: string;
  productId: string;
  supermarketId?: string;
  supermarketName: string;
  brand?: string;
  date: string;
  pricePaid: number;
  packageSize: number;
  unitsPerPackage: number;
  unit: UnitCode;
  normalizedPrice: number;
  normalizedUnit: string;
  sourceType: PriceSourceType;
  purchaseId?: string;
  isDemo?: boolean;
  createdAt: string;
}

export interface ReceiptRecord {
  linkedPurchaseId?: string;
  id: string;
  accessKey?: string;
  cnpj?: string;
  supermarketName: string;
  purchaseDate?: string;
  totalAmount?: number;
  status: 'pending_offline' | 'parsed' | 'imported' | 'error';
  images: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataUrl: string }>;
  parsedData?: ParsedReceiptData;
  errorMessage?: string;
  createdAt: string;
  importedAt?: string;
  isDemo?: boolean;
}

export interface ParsedReceiptItem {
  packageContent?: { count: number; size: number; unit: UnitCode };
  rawName: string;
  suggestedProductName: string;
  matchedProductId?: string;
  quantity: number;
  unit: UnitCode;
  unitPrice: number;
  discount: number;
  totalPrice: number;
  confidence: 'high' | 'medium' | 'low';
  targetLocationId?: string;
  include?: boolean;
}

export interface ParsedReceiptData {
  supermarketName: string;
  cnpj: string;
  accessKey: string;
  purchaseDate: string;
  totalAmount: number;
  discountTotal?: number;
  items: ParsedReceiptItem[];
  warnings: string[];
}

export interface ReceiptAlias {
  id: string;
  rawNameNormalized: string;
  rawNameExample: string;
  productId: string;
  updatedAt: string;
}

export interface MonthlyBudget {
  monthKey: string; // YYYY-MM
  amount: number;
  updatedAt: string;
}

export interface PendingSyncOp {
  id: string;
  idempotencyKey: string;
  entity: string;
  entityId: string;
  operation: 'create' | 'update' | 'delete';
  payload?: unknown;
  createdAt: string;
  syncedAt?: string;
  status: 'pending' | 'synced' | 'conflict';
}

export interface AppSettings {
  id: string;
  greetingName: string;
  theme: 'light' | 'dark';
  defaultBudget: number;
  stockGreenThreshold: number; // default 40 (%)
  stockYellowThreshold: number; // default 15 (%)
  priceCheapPct: number; // default 10 (% below median)
  priceExpensivePct: number; // default 10 (% above median)
  safetyStockDays: number; // default 3 days
  expiryWarningDays: number[]; // default [30, 15, 7, 3]
  pantryViewMode: PantryViewMode;
  pantryGroupBy: PantryGroupBy;
  lastOfflineReadyAt?: string;
  lastSyncAt?: string;
  activeListId?: string;
  demoModeActive: boolean;
  cestaBasicaSeeded?: boolean;
  firebaseProjectId?: string;
  cloudSyncEnabled: boolean;
}
