import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  ScanBarcode,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useRef, useState } from 'react';
import {
  addPriceRecord,
  db,
  isReceiptAlreadyImported,
  recordStockMovement,
  rememberReceiptAlias,
} from '../db/database.ts';
import { useOnlineStatus } from '../hooks/usePWA.ts';
import { compressImageFile } from '../lib/calculations.ts';
import { createId, formatBRL, formatDateBR, normalizeText, parseNumberBR, todayISO } from '../lib/format.ts';
import { UNIT_LIST } from '../lib/units.ts';
import type {
  ParsedReceiptData,
  ParsedReceiptItem,
  Product,
  ReceiptAlias,
  ReceiptRecord,
  StorageLocation,
  Supermarket,
  UnitCode,
} from '../types/domain.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';

export function ReceiptScreen({
  products,
  supermarkets,
  locations,
  receipts,
  aliases,
  onBack,
  onToast,
}: {
  products: Product[];
  supermarkets: Supermarket[];
  locations: StorageLocation[];
  receipts: ReceiptRecord[];
  aliases: ReceiptAlias[];
  onBack: () => void;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
}) {
  const isOnline = useOnlineStatus();
  const camRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [images, setImages] = useState<Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataUrl: string; base64: string }>>([]);
  const [processing, setProcessing] = useState(false);
  const [reviewData, setReviewData] = useState<ParsedReceiptData | null>(null);
  const [activeReceiptId, setActiveReceiptId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState(false);

  const handleAddFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = Math.max(0, 5 - images.length);
    const chosen = Array.from(files).slice(0, remaining);
    try {
      const processed = await Promise.all(chosen.map((f) => compressImageFile(f, 1280, 0.8)));
      setImages((prev) => [...prev, ...processed]);
      setErrorMsg(null);
    } catch {
      onToast('Não foi possível ler uma das imagens selecionadas.', 'error');
    }
  };

  const applyLearnedAliases = (data: ParsedReceiptData): ParsedReceiptData => {
    const aliasMap = new Map(aliases.map((a) => [a.rawNameNormalized, a.productId]));
    return {
      ...data,
      items: data.items.map((it) => {
        const learned = aliasMap.get(normalizeText(it.rawName));
        return {
          ...it,
          matchedProductId: learned || it.matchedProductId || '',
          targetLocationId: locations[3]?.id ?? locations[0]?.id ?? 'loc_outros',
          include: true,
        };
      }),
    };
  };

  const handleSaveOfflineQueue = async () => {
    if (images.length === 0) return;
    const rec: ReceiptRecord = {
      id: createId('rec'),
      supermarketName: 'Cupom pendente',
      status: 'pending_offline',
      images: images.map((i) => ({ mimeType: i.mimeType, dataUrl: i.dataUrl })),
      createdAt: new Date().toISOString(),
    };
    await db.receipts.put(rec);
    setImages([]);
    onToast('Fotos salvas localmente! Processe quando a internet voltar.', 'info');
  };

  const handleProcessWithGemini = async (
    sourceImages = images,
    existingReceiptId?: string,
  ) => {
    if (sourceImages.length === 0) return;
    if (!isOnline) {
      await handleSaveOfflineQueue();
      return;
    }

    setProcessing(true);
    setErrorMsg(null);
    setDuplicateWarning(false);

    try {
      const res = await fetch('/api/receipts/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: sourceImages.map((i) => ({ mimeType: i.mimeType, base64: i.base64 })),
          knownProducts: products.slice(0, 120).map((p) => ({ id: p.id, name: p.name, brand: p.brand })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.receipt) {
        setErrorMsg(json?.error || 'Não foi possível interpretar o cupom fiscal.');
        return;
      }

      const enriched = applyLearnedAliases(json.receipt as ParsedReceiptData);
      const isDup = await isReceiptAlreadyImported(enriched.accessKey);
      setDuplicateWarning(isDup);
      setReviewData(enriched);
      setActiveReceiptId(existingReceiptId ?? null);
    } catch {
      setErrorMsg('Falha de conexão ao enviar cupom. Você pode salvar localmente para processar depois.');
    } finally {
      setProcessing(false);
    }
  };

  const handleStartManualEntry = () => {
    setReviewData({
      supermarketName: supermarkets[0]?.name ?? '',
      cnpj: '',
      accessKey: '',
      purchaseDate: todayISO(),
      totalAmount: 0,
      discountTotal: 0,
      items: [
        {
          rawName: '',
          suggestedProductName: '',
          matchedProductId: '',
          quantity: 1,
          unit: 'un',
          unitPrice: 0,
          discount: 0,
          totalPrice: 0,
          confidence: 'high',
          targetLocationId: locations[3]?.id ?? 'loc_despensa',
          include: true,
        },
      ],
      warnings: [],
    });
    setDuplicateWarning(false);
  };

  const handleConfirmImport = async () => {
    if (!reviewData) return;
    const cleanKey = (reviewData.accessKey || '').replace(/\D/g, '');
    if (cleanKey.length >= 10 && (await isReceiptAlreadyImported(cleanKey))) {
      onToast('Este cupom fiscal (mesma chave de acesso) já foi importado anteriormente.', 'warning');
      return;
    }

    const chosen = reviewData.items.filter((i) => i.include !== false && (i.suggestedProductName || i.rawName));
    if (chosen.length === 0) {
      onToast('Selecione ao menos um item para importar.', 'warning');
      return;
    }

    const now = new Date().toISOString();
    const marketName = reviewData.supermarketName.trim() || 'Supermercado';
    let market = supermarkets.find((m) => normalizeText(m.name) === normalizeText(marketName));
    if (!market) {
      market = {
        id: createId('mkt'),
        name: marketName,
        cnpj: reviewData.cnpj || undefined,
        createdAt: now,
      };
      await db.supermarkets.put(market);
    }

    const purchaseId = createId('pur');
    const itemsSum = chosen.reduce((s, i) => s + (i.totalPrice || i.unitPrice * i.quantity), 0);
    const totalAmount = reviewData.totalAmount > 0 ? reviewData.totalAmount : itemsSum;

    await db.purchases.put({
      id: purchaseId,
      idempotencyKey: cleanKey ? `nfce:${cleanKey}` : createId('rec_pur'),
      supermarketId: market.id,
      supermarketName: market.name,
      purchaseDate: reviewData.purchaseDate || todayISO(),
      totalAmount,
      discountTotal: reviewData.discountTotal ?? 0,
      itemCount: chosen.length,
      source: 'receipt',
      accessKey: cleanKey || undefined,
      createdAt: now,
    });

    for (const item of chosen) {
      let productId = item.matchedProductId || '';
      let product = productId ? await db.products.get(productId) : undefined;

      if (!product) {
        productId = createId('prod');
        product = {
          id: productId,
          name: item.suggestedProductName.trim() || item.rawName.trim(),
          categoryId: 'cat_outros',
          locationId: item.targetLocationId || locations[3]?.id || 'loc_outros',
          packageSize: item.quantity > 0 ? item.quantity : 1,
          unit: item.unit || 'un',
          unitsPerPackage: 1,
          currentStock: 0,
          minStock: 0,
          idealStock: item.quantity > 0 ? item.quantity : 1,
          controlMethod: 'auto',
          stockConfidence: 'confirmed',
          lastUpdatedAt: now,
          isFavorite: false,
          autoReplenish: true,
          monitoringEnabled: true,
          createdAt: now,
        };
        await db.products.put(product);
      } else if (item.rawName.trim()) {
        await rememberReceiptAlias(item.rawName, product.id);
      }

      const itemTotal = item.totalPrice > 0 ? item.totalPrice : item.unitPrice * item.quantity;
      const unitP = item.quantity > 0 ? itemTotal / item.quantity : 0;

      await db.purchaseItems.put({
        id: createId('pitem'),
        purchaseId,
        productId: product.id,
        productName: product.name,
        categoryId: product.categoryId,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: unitP,
        discount: item.discount || 0,
        totalPrice: itemTotal,
      });

      await recordStockMovement({
        productId: product.id,
        quantityDelta: item.quantity,
        type: 'purchase',
        source: `Cupom ${market.name}`,
        unitPrice: unitP,
        idempotencyKey: `mov:${purchaseId}:${item.rawName}:${itemTotal}`,
      });

      if (itemTotal > 0 && item.quantity > 0) {
        await addPriceRecord({
          productId: product.id,
          supermarketId: market.id,
          supermarketName: market.name,
          brand: product.brand,
          date: reviewData.purchaseDate || todayISO(),
          pricePaid: itemTotal,
          packageSize: item.quantity,
          unit: item.unit,
          sourceType: 'receipt',
          purchaseId,
          idempotencyKey: `price:${purchaseId}:${product.id}:${itemTotal}`,
        });
      }
    }

    if (activeReceiptId) {
      await db.receipts.update(activeReceiptId, { status: 'imported', importedAt: now });
    }

    setReviewData(null);
    setImages([]);
    setActiveReceiptId(null);
    onToast('Cupom importado! Estoque, preços e gastos atualizados.');
    onBack();
  };

  const pendingOfflineReceipts = receipts.filter((r) => r.status === 'pending_offline');

  const reviewSum = reviewData
    ? reviewData.items
        .filter((i) => i.include !== false)
        .reduce((s, i) => s + (i.totalPrice || i.unitPrice * i.quantity), 0)
    : 0;
  const totalMismatch =
    reviewData && reviewData.totalAmount > 0 && Math.abs(reviewSum - reviewData.totalAmount) > 0.5;

  const updateReviewItem = (idx: number, patch: Partial<ParsedReceiptItem>) => {
    setReviewData((prev) =>
      prev
        ? { ...prev, items: prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }
        : prev,
    );
  };

  return (
    <div className="space-y-5 max-w-2xl mx-auto">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" /> Voltar
        </button>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Registrar cupom fiscal</h1>
      </div>

      {!reviewData ? (
        <div className="space-y-4">
          {!isOnline && (
            <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/50">
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                Você está sem internet. Você pode fotografar o cupom normalmente e salvar as imagens no aparelho para processar assim que a conexão voltar.
              </p>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Envie de 1 a 5 fotos do cupom fiscal (cupons compridos são unidos automaticamente sem duplicar itens).
            </p>

            <input
              ref={camRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              className="hidden"
              onChange={(e) => handleAddFiles(e.target.files)}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => handleAddFiles(e.target.files)}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => camRef.current?.click()}
                className="min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 cursor-pointer"
              >
                <Camera className="w-4 h-4" /> Fotografar
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ImageIcon className="w-4 h-4" /> Galeria
              </button>
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ScanBarcode className="w-4 h-4" /> QR Code
              </button>
            </div>

            {images.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {images.map((img, i) => (
                    <div key={i} className="relative aspect-[3/4] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <img src={img.dataUrl} alt={`Parte ${i + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                        className="absolute top-1 right-1 rounded-full bg-slate-900/75 p-1 text-white cursor-pointer"
                        aria-label="Remover foto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {errorMsg && (
                  <p className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => handleProcessWithGemini()}
                    className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {processing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    {processing ? 'Interpretando cupom...' : isOnline ? 'Interpretar com IA' : 'Salvar para processar depois'}
                  </button>
                  {isOnline && (
                    <button
                      type="button"
                      onClick={handleSaveOfflineQueue}
                      className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Salvar offline
                    </button>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleStartManualEntry}
              className="w-full min-h-[42px] rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              Ou digitar compra manualmente
            </button>
          </div>

          {pendingOfflineReceipts.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cupons salvos para processar ({pendingOfflineReceipts.length})
              </h2>
              {pendingOfflineReceipts.map((rec) => (
                <div key={rec.id} className="flex items-center justify-between gap-3 py-2 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <p className="text-sm font-medium">{rec.images.length} foto(s) salva(s)</p>
                    <p className="text-xs text-slate-500">{formatDateBR(rec.createdAt)}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!isOnline || processing}
                      onClick={() =>
                        handleProcessWithGemini(
                          rec.images.map((im) => ({
                            ...im,
                            base64: im.dataUrl.split(',')[1] || '',
                          })),
                          rec.id,
                        )
                      }
                      className="min-h-[38px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                    >
                      Processar
                    </button>
                    <button
                      type="button"
                      onClick={() => db.receipts.delete(rec.id)}
                      className="min-h-[38px] px-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {duplicateWarning && (
            <div className="flex items-start gap-2 rounded-2xl bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-900/50">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <p>Atenção: uma nota fiscal com esta mesma chave de acesso já foi importada. Não recomendamos duplicar.</p>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Revisão antes de confirmar
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Supermercado</label>
                <input
                  type="text"
                  value={reviewData.supermarketName}
                  onChange={(e) => setReviewData({ ...reviewData, supermarketName: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Data da compra</label>
                <input
                  type="date"
                  value={reviewData.purchaseDate}
                  onChange={(e) => setReviewData({ ...reviewData, purchaseDate: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Total do cupom (R$)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={String(reviewData.totalAmount).replace('.', ',')}
                  onChange={(e) => setReviewData({ ...reviewData, totalAmount: parseNumberBR(e.target.value) })}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Soma dos itens selecionados</label>
                <div className={`min-h-[42px] flex items-center rounded-xl px-3 text-sm font-mono font-semibold tabular-nums ${totalMismatch ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'}`}>
                  {formatBRL(reviewSum)} {totalMismatch ? '(diverge)' : '(confere)'}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {reviewData.items.map((item, idx) => (
              <div
                key={idx}
                className={`rounded-2xl bg-white dark:bg-slate-900 border p-3.5 space-y-2.5 ${
                  item.confidence === 'low'
                    ? 'border-amber-400 dark:border-amber-700'
                    : 'border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={item.include !== false}
                    onChange={(e) => updateReviewItem(idx, { include: e.target.checked })}
                    className="mt-1 w-4 h-4 accent-emerald-600 shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <input
                      type="text"
                      value={item.suggestedProductName}
                      onChange={(e) => updateReviewItem(idx, { suggestedProductName: e.target.value })}
                      placeholder="Nome do produto"
                      className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 text-sm font-semibold"
                    />
                    {item.rawName && (
                      <p className="text-[11px] text-slate-500">
                        Cupom: {item.rawName}
                        {item.confidence === 'low' ? ' · baixa confiança — confira' : ''}
                      </p>
                    )}
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={String(item.quantity).replace('.', ',')}
                        onChange={(e) => updateReviewItem(idx, { quantity: parseNumberBR(e.target.value) || 0 })}
                        placeholder="Qtd"
                        className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-2 text-xs font-mono tabular-nums"
                      />
                      <select
                        value={item.unit}
                        onChange={(e) => updateReviewItem(idx, { unit: e.target.value as UnitCode })}
                        className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 text-xs"
                      >
                        {UNIT_LIST.map((u) => (
                          <option key={u.code} value={u.code}>{u.shortLabel}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={String(item.totalPrice).replace('.', ',')}
                        onChange={(e) => updateReviewItem(idx, { totalPrice: parseNumberBR(e.target.value) })}
                        placeholder="Total R$"
                        className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-2 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <select
                      value={item.matchedProductId || ''}
                      onChange={(e) => updateReviewItem(idx, { matchedProductId: e.target.value })}
                      className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 text-xs"
                    >
                      <option value="">Criar como produto novo</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          Associar a: {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setReviewData(null)}
              className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
            >
              Confirmar e atualizar despensa
            </button>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        onDetected={(code) => {
          onToast(
            'QR Code lido! A consulta direta ao portal da SEFAZ varia por estado — fotografe o cupom para importar os itens com segurança.',
            'info',
          );
          if (code.replace(/\D/g, '').length >= 40) {
            handleStartManualEntry();
            setReviewData((prev) => (prev ? { ...prev, accessKey: code.replace(/\D/g, '') } : prev));
          }
        }}
      />
    </div>
  );
}
