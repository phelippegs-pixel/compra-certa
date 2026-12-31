import { Camera, Image as ImageIcon, ScanBarcode, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { db, queueSyncOp, saveProductEdit } from '../db/database.ts';
import { compressImageFile } from '../lib/calculations.ts';
import { createId, formatBRL, parseNumberBR, todayISO } from '../lib/format.ts';
import { UNIT_LIST } from '../lib/units.ts';
import type {
  Category,
  Product,
  StockControlMethod,
  StorageLocation,
  Supermarket,
  UnitCode,
} from '../types/domain.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { ModalShell } from './UIComponents.tsx';

export function ProductFormModal({
  open,
  onClose,
  editingProduct,
  categories,
  locations,
  supermarkets,
  prefillBarcode,
  onSaved,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  editingProduct?: Product | null;
  categories: Category[];
  locations: StorageLocation[];
  supermarkets: Supermarket[];
  prefillBarcode?: string;
  onSaved?: (product: Product) => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error') => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const camRef = useRef<HTMLInputElement | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(Boolean(editingProduct));
  const [scannerOpen, setScannerOpen] = useState(false);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [groupKey, setGroupKey] = useState('');
  const [categoryId, setCategoryId] = useState('cat_mercearia');
  const [locationId, setLocationId] = useState('loc_despensa');
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState<UnitCode>('un');
  const [packageSize, setPackageSize] = useState('1');
  const [unitsPerPackage, setUnitsPerPackage] = useState('1');
  const [currentStock, setCurrentStock] = useState('0');
  const [minStock, setMinStock] = useState('0');
  const [idealStock, setIdealStock] = useState('0');
  const [maxStock, setMaxStock] = useState('');
  const [dailyConsumption, setDailyConsumption] = useState('');
  const [controlMethod, setControlMethod] = useState<StockControlMethod>('auto');
  const [expiryDate, setExpiryDate] = useState('');
  const [lastPaidPrice, setLastPaidPrice] = useState('');
  const [syncAverageCost, setSyncAverageCost] = useState(false);
  const [lastSupermarketId, setLastSupermarketId] = useState('');
  const [isFavorite, setIsFavorite] = useState(false);
  const [autoReplenish, setAutoReplenish] = useState(true);
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingProduct) {
      setShowAdvanced(true);
      setName(editingProduct.name);
      setBrand(editingProduct.brand ?? '');
      setGroupKey(editingProduct.groupKey ?? '');
      setCategoryId(editingProduct.categoryId);
      setLocationId(editingProduct.locationId);
      setBarcode(editingProduct.barcode ?? '');
      setDescription(editingProduct.description ?? '');
      setUnit(editingProduct.unit);
      setPackageSize(String(editingProduct.packageSize).replace('.', ','));
      setUnitsPerPackage(String(editingProduct.unitsPerPackage || 1));
      setCurrentStock(String(editingProduct.currentStock).replace('.', ','));
      setMinStock(String(editingProduct.minStock).replace('.', ','));
      setIdealStock(String(editingProduct.idealStock).replace('.', ','));
      setMaxStock(editingProduct.maxStock ? String(editingProduct.maxStock).replace('.', ',') : '');
      setDailyConsumption(
        editingProduct.dailyConsumption ? String(editingProduct.dailyConsumption).replace('.', ',') : '',
      );
      setControlMethod(editingProduct.controlMethod);
      setExpiryDate(editingProduct.expiryDate ?? '');
      setLastPaidPrice(
        editingProduct.lastPaidPrice ? String(editingProduct.lastPaidPrice).replace('.', ',') : '',
      );
      setSyncAverageCost(false);
      setLastSupermarketId(editingProduct.lastSupermarketId ?? '');
      setIsFavorite(editingProduct.isFavorite);
      setAutoReplenish(editingProduct.autoReplenish);
      setImageDataUrl(editingProduct.imageDataUrl);
    } else {
      setShowAdvanced(false);
      setName('');
      setBrand('');
      setGroupKey('');
      setCategoryId(categories[4]?.id ?? categories[0]?.id ?? 'cat_outros');
      setLocationId(locations[3]?.id ?? locations[0]?.id ?? 'loc_outros');
      setBarcode(prefillBarcode ?? '');
      setDescription('');
      setUnit('un');
      setPackageSize('1');
      setUnitsPerPackage('1');
      setCurrentStock('1');
      setMinStock('0');
      setIdealStock('2');
      setMaxStock('');
      setDailyConsumption('');
      setControlMethod('auto');
      setExpiryDate('');
      setLastPaidPrice('');
      setSyncAverageCost(false);
      setLastSupermarketId('');
      setIsFavorite(false);
      setAutoReplenish(true);
      setImageDataUrl(undefined);
    }
  }, [open, editingProduct, categories, locations, prefillBarcode]);

  const handleImagePick = async (file?: File | null) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 480, 0.72);
      setImageDataUrl(compressed.dataUrl);
      onToast('Foto comprimida e salva localmente.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao processar imagem.', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      onToast('Informe o nome do produto.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const stockNum = Math.max(0, parseNumberBR(currentStock));
      const minNum = Math.max(0, parseNumberBR(minStock));
      const idealNum = Math.max(0, parseNumberBR(idealStock));
      const packNum = Math.max(0.01, parseNumberBR(packageSize) || 1);
      const uppNum = Math.max(1, Math.round(parseNumberBR(unitsPerPackage) || 1));
      const dailyNum = parseNumberBR(dailyConsumption);
      const priceNum = parseNumberBR(lastPaidPrice);
      const maxNum = parseNumberBR(maxStock);

      if (editingProduct) {
        const updated: Product = {
          ...editingProduct,
          name: trimmed,
          brand: brand.trim() || undefined,
          groupKey: groupKey.trim() || undefined,
          categoryId,
          locationId,
          barcode: barcode.trim() || undefined,
          description: description.trim() || undefined,
          unit,
          packageSize: packNum,
          unitsPerPackage: uppNum,
          minStock: minNum,
          idealStock: idealNum,
          maxStock: maxNum > 0 ? maxNum : undefined,
          dailyConsumption: dailyNum > 0 ? dailyNum : undefined,
          monthlyConsumption: dailyNum > 0 ? dailyNum * 30 : undefined,
          controlMethod,
          expiryDate: expiryDate || undefined,
          lastPaidPrice: priceNum > 0 ? priceNum : editingProduct.lastPaidPrice,
          averageCost:
            priceNum > 0 &&
            (syncAverageCost || Math.abs(priceNum - (editingProduct.lastPaidPrice ?? 0)) > 0.0001)
              ? priceNum
              : editingProduct.averageCost,
          lastSupermarketId: lastSupermarketId || undefined,
          isFavorite,
          autoReplenish,
          imageDataUrl,
          lastUpdatedAt: now,
        };
        const saved = await saveProductEdit(editingProduct, updated, stockNum);
        if (!saved) {
          onToast('O produto mudou enquanto você editava. Feche e abra de novo para conferir o estoque.', 'warning');
          return;
        }
        onToast('Produto atualizado com sucesso.');
        onSaved?.(saved);
      } else {
        const newProduct: Product = {
          id: createId('prod'),
          name: trimmed,
          brand: brand.trim() || undefined,
          groupKey: groupKey.trim() || undefined,
          categoryId,
          locationId,
          barcode: barcode.trim() || undefined,
          description: description.trim() || undefined,
          unit,
          packageSize: packNum,
          unitsPerPackage: uppNum,
          currentStock: stockNum,
          minStock: minNum,
          idealStock: idealNum > 0 ? idealNum : Math.max(stockNum, packNum),
          maxStock: maxNum > 0 ? maxNum : undefined,
          dailyConsumption: dailyNum > 0 ? dailyNum : undefined,
          monthlyConsumption: dailyNum > 0 ? dailyNum * 30 : undefined,
          controlMethod,
          stockConfidence: 'confirmed',
          lastCheckedDate: now,
          lastPurchaseDate: stockNum > 0 ? todayISO() : undefined,
          lastUpdatedAt: now,
          expiryDate: expiryDate || undefined,
          lastPaidPrice: priceNum > 0 ? priceNum : undefined,
          averageCost: priceNum > 0 ? priceNum : undefined,
          lastSupermarketId: lastSupermarketId || undefined,
          isFavorite,
          autoReplenish,
          monitoringEnabled: true,
          imageDataUrl,
          createdAt: now,
        };
        await db.products.put(newProduct);
        if (stockNum > 0) {
          await db.stockMovements.put({
            id: createId('mov'),
            idempotencyKey: `init:${newProduct.id}`,
            productId: newProduct.id,
            timestamp: now,
            quantityDelta: stockNum,
            unit: newProduct.unit,
            type: 'initial',
            source: 'Estoque inicial',
            previousStock: 0,
            newStock: stockNum,
            unitPrice: priceNum > 0 ? priceNum : undefined,
            totalValue: priceNum > 0 ? priceNum * stockNum : undefined,
          });
          if (expiryDate) {
            await db.stockBatches.put({
              id: createId('batch'),
              productId: newProduct.id,
              quantity: stockNum,
              expiryDate,
              unitCost: priceNum > 0 ? priceNum : undefined,
              createdAt: now,
            });
          }
        }
        await queueSyncOp('product', newProduct.id, 'create', { name: newProduct.name });
        onToast('Produto cadastrado na despensa.');
        onSaved?.(newProduct);
      }
      onClose();
    } catch {
      onToast('Erro ao salvar o produto.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalShell
        open={open}
        title={editingProduct ? 'Editar produto' : 'Cadastrar produto'}
        onClose={onClose}
        maxWidth="max-w-xl"
        footer={
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="product-form"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : editingProduct ? 'Salvar alterações' : 'Salvar produto'}
            </button>
          </div>
        }
      >
        <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
          {/* Quick Essentials */}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Nome do produto *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Leite integral, Muçarela, Café..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quantidade atual *
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={currentStock}
                onChange={(e) => setCurrentStock(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unidade *
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as UnitCode)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {UNIT_LIST.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Categoria
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Local na casa
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Photo picker */}
          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Foto do produto (salva offline)
            </span>
            <div className="flex items-center gap-3">
              {imageDataUrl && (
                <div className="relative w-16 h-16 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0">
                  <img src={imageDataUrl} alt={name} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setImageDataUrl(undefined)}
                    className="absolute top-0.5 right-0.5 rounded-full bg-slate-900/70 p-1 text-white cursor-pointer"
                    aria-label="Remover foto"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  ref={camRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handleImagePick(e.target.files?.[0])}
                />
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleImagePick(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => camRef.current?.click()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-emerald-600" />
                  Fotografar
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-emerald-600" />
                  Galeria
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            {showAdvanced ? 'Ocultar opções avançadas' : 'Mostrar mais detalhes (marca, mínimo, ideal, validade, código)'}
          </button>

          {showAdvanced && (
            <div className="space-y-4 pt-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Marca
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Ex.: Fleuri"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Grupo (marcas equivalentes)
                  </label>
                  <input
                    type="text"
                    value={groupKey}
                    onChange={(e) => setGroupKey(e.target.value)}
                    placeholder="Ex.: mucarela"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Código de barras
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="EAN-13"
                    className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="min-h-[42px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                    aria-label="Ler código de barras"
                  >
                    <ScanBarcode className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Estoque mínimo
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Estoque ideal
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={idealStock}
                    onChange={(e) => setIdealStock(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Máximo (opc.)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxStock}
                    onChange={(e) => setMaxStock(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tamanho embalagem ({unit})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={packageSize}
                    onChange={(e) => setPackageSize(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Consumo médio/dia ({unit})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={dailyConsumption}
                    onChange={(e) => setDailyConsumption(e.target.value)}
                    placeholder="Opcional"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Método de controle de estoque
                </label>
                <select
                  value={controlMethod}
                  onChange={(e) => setControlMethod(e.target.value as StockControlMethod)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="auto">Consumo automático (leite, arroz, café, fraldas)</option>
                  <option value="manual">Controle manual (ovos, congelados, sabonetes)</option>
                  <option value="percentage">Porcentagem da embalagem (detergente, óleo, shampoo)</option>
                  <option value="binary">Disponível ou esgotado (temperos, sal, vinagre)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Validade (opcional)
                  </label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Último preço por {unit} (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={lastPaidPrice}
                    onChange={(e) => setLastPaidPrice(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                  />
                  {editingProduct &&
                    editingProduct.averageCost !== undefined &&
                    editingProduct.averageCost > 0 &&
                    Math.abs(editingProduct.averageCost - (parseNumberBR(lastPaidPrice) || 0)) > 0.01 && (
                      <label className="mt-1.5 flex items-start gap-2 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={syncAverageCost || Math.abs((parseNumberBR(lastPaidPrice) || 0) - (editingProduct.lastPaidPrice ?? 0)) > 0.0001}
                          onChange={(e) => setSyncAverageCost(e.target.checked)}
                          className="mt-0.5 accent-emerald-600"
                        />
                        <span>
                          Atualizar custo médio do estoque ({formatBRL(editingProduct.averageCost)}/{unit}) para este valor
                        </span>
                      </label>
                    )}
                </div>
              </div>

              {supermarkets.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Último supermercado
                  </label>
                  <select
                    value={lastSupermarketId}
                    onChange={(e) => setLastSupermarketId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                  >
                    <option value="">Não especificado</option>
                    {supermarkets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex.: Preferir sem lactose"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>

              <div className="flex flex-wrap gap-5 pt-1">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={isFavorite}
                    onChange={(e) => setIsFavorite(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                  Produto favorito
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={autoReplenish}
                    onChange={(e) => setAutoReplenish(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                  Reposição automática
                </label>
              </div>
            </div>
          )}
        </form>
      </ModalShell>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          setBarcode(code);
          onToast(`Código lido: ${code}`, 'success');
        }}
      />
    </>
  );
}
