import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft, Camera, CheckCircle2, Image as ImageIcon, Loader2,
  ScanBarcode, Trash2, WifiOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { conflictingSize, readableName } from '../lib/receiptNames.ts';
import { prepareContent } from '../lib/content.ts';
import { db, isReceiptAlreadyImported } from '../db/database.ts';
import { importReceipt, receiptLineTotal } from '../db/checkout.ts';
import { useOnlineStatus } from '../hooks/usePWA.ts';
import { compressImageFile } from '../lib/calculations.ts';
import { createId, formatBRL, formatDateBR, normalizeText, todayISO } from '../lib/format.ts';
import type {
  ParsedReceiptData, Product, Purchase, ReceiptAlias, ReceiptRecord, StorageLocation, Supermarket,
} from '../types/domain.ts';
import { FiscalScanner } from './FiscalScanner.tsx';
import { fiscalLink, readCopiedNote, readFiscalCode } from '../lib/nfce.ts';
import { ReceiptReview, emptyReceiptRow } from './ReceiptReview.tsx';

const newPurchase = 'create_purchase';

function purchaseLabel(p: Purchase) {
  const time = new Date(p.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return formatDateBR(p.purchaseDate) + ' · ' + time + ' · ' + p.supermarketName + ' · '
    + p.itemCount + (p.itemCount === 1 ? ' item' : ' itens') + ' · '
    + (p.totalPending || !p.totalAmount ? 'Total pendente' : formatBRL(p.totalAmount));
}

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
  const pdfRef = useRef<HTMLInputElement | null>(null);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [returned] = useState(() => window.history.state?.receiptReturn?.expires > Date.now()
    ? window.history.state.receiptReturn : null);
  useEffect(() => {
    const clear = () => {
      if (window.history.state?.receiptReturn) window.history.replaceState({ ...window.history.state, receiptReturn: null }, '');
    };
    clear();
    window.addEventListener('pageshow', clear);
    return () => { window.removeEventListener('pageshow', clear); clear(); };
  }, []);

  const [images, setImages] = useState<Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataUrl: string; base64: string }>>([]);
  const [processing, setProcessing] = useState(false);
  const [readingId, setReadingId] = useState('');
  const [failedId, setFailedId] = useState('');
  const [seconds, setSeconds] = useState(0);
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!readingId) return;
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [readingId]);
  const [reviewData, setReviewData] = useState<ParsedReceiptData | null>(null);
  const [activeReceiptId, setActiveReceiptId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  useEffect(() => {
    if (reviewData || errorMsg || readingId) heading.current?.scrollIntoView({block: 'start'});
  }, [Boolean(reviewData), errorMsg, readingId]);
  const [qrOpen, setQrOpen] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [retryCode, setRetryCode] = useState<string>(returned?.code ?? '');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [verification, setVerification] = useState(false);
  const [destination, setDestination] = useState<string>(returned?.destination ?? '');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const available = useLiveQuery(() => db.purchases
    .filter(p => p.source === 'shopping_mode' && !p.receiptId && !p.accessKey)
    .reverse().sortBy('createdAt'), []);
  const selected = destination || (available?.length === 0 ? newPurchase : '');
  const linkedPurchaseId = selected && selected !== newPurchase ? selected : undefined;
  const linked = available?.find(p => p.id === linkedPurchaseId);
  const selectionValid = selected === newPurchase || Boolean(linked);
  const pending = receipts.filter(r => r.status === 'pending_offline' || r.status === 'parsed');
  const locationId = locations.find(l => l.id === 'loc_despensa')?.id ?? locations[0]?.id ?? 'loc_outros';

  const handleAddFiles = async (files: FileList | null) => {
    if (!files?.length || processing) return;
    setProcessing(true);
    try {
      const chosen = Array.from(files).slice(0, 5 - images.length);
      const result = await Promise.all(chosen.map(f => compressImageFile(f, 1280, 0.8)));
      setImages(prev => [...prev, ...result]);
      setErrorMsg(null);
    } catch {
      onToast('Não foi possível ler uma das imagens selecionadas.', 'error');
    } finally {
      setProcessing(false);
      if (camRef.current) camRef.current.value = '';
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applyLearnedAliases = (data: ParsedReceiptData): ParsedReceiptData => {
    const aliasMap = new Map(aliases.map(a => [a.rawNameNormalized, a.productId]));
    return {
      ...data,
      items: data.items.map(it => {
        const suggested = readableName(it.rawName, it.suggestedProductName);
        const known = aliasMap.get(normalizeText(it.rawName));
        const match = products.find(p => p.id === (known || it.matchedProductId));
        const mismatch = conflictingSize(it.rawName, match?.name ?? suggested);
        return prepareContent({
          ...it, matchedProductId: mismatch ? '' : match?.id ?? '',
          suggestedProductName: conflictingSize(it.rawName, suggested) ? it.rawName : suggested,
          confidence: mismatch ? 'low' as const : it.confidence,
          targetLocationId: locationId, include: true,
          totalPrice: receiptLineTotal(it),
        }, products, aliases);
      }),
    };
  };

  const processImages = async (readNow: boolean, queued?: ReceiptRecord) => {
    if (busy.current || processing) return;
    if (!queued && (!images.length || !selectionValid)) {
      onToast('Escolha uma compra ou indique que é outra compra.', 'warning');
      return;
    }
    busy.current = true;
    setProcessing(true);
    setErrorMsg(null);
    let stored = Boolean(queued);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    setFailedId('');
    try {
      const rec: ReceiptRecord = queued ?? {
        id: createId('rec'), linkedPurchaseId, accessKey: readFiscalCode(retryCode)?.key,
        supermarketName: linked?.supermarketName ?? 'Cupom pendente',
        status: 'pending_offline', createdAt: new Date().toISOString(),
        images: images.map(({ mimeType, dataUrl }) => ({ mimeType, dataUrl })),
      };
      // Persist the pictures before any network request, including online attempts.
      if (!queued) {
        await db.receipts.add(rec);
        stored = true;
        setImages([]);
      }
      let data = rec.parsedData;
      if (!data && (!isOnline || !readNow)) {
        onToast('Fotos salvas neste aparelho. Processe o cupom ao voltar à internet.', 'info');
        return;
      }
      if (!data) {
        setSeconds(0);
        setReadingId(rec.id);
        setFailedId(rec.id);
        const controller = new AbortController();
        request.current = controller;
        timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 180000);
        const res = await fetch('/api/receipts/parse', {
          signal: controller.signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            images: rec.images.map(i => ({ mimeType: i.mimeType, base64: i.dataUrl.split(',')[1] })),
            knownProducts: products.slice(0, 120).map(p => ({ id: p.id, name: p.name, brand: p.brand })),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json?.receipt) {
          setErrorMsg(json?.error || 'Fotos salvas. Tente processar novamente.');
          return;
        }
        if (rec.accessKey && rec.accessKey !== String(json.receipt.accessKey ?? '').replace(/\D/g, '')) {
          setErrorMsg('A chave lida não confere com o QR Code. Confira o arquivo ou tente a leitura novamente.');
          return;
        }
        data = applyLearnedAliases(json.receipt as ParsedReceiptData);
        const result = data;
        await db.transaction('rw', db.receipts, async () => {
          const current = await db.receipts.get(rec.id);
          if (current?.status !== 'pending_offline') throw new Error('Cupom processado em outra tela.');
          await db.receipts.update(rec.id, { status: 'parsed', parsedData: result });
        });
      }
      setActiveReceiptId(rec.id);
      setDestination(rec.linkedPurchaseId ?? newPurchase);
      setFailedId('');
      setReviewData(data);
    } catch {
      setErrorMsg(timedOut ? 'A leitura demorou mais de 3 minutos. O cupom continua salvo. Toque em Tentar novamente.'
        : request.current?.signal.aborted ? 'Leitura interrompida. O cupom continua salvo e a compra não foi lançada.'
        : stored
        ? 'Não foi possível ler o cupom. Confira os cupons salvos e tente novamente.'
        : 'Não foi possível salvar as fotos. Confira o espaço disponível neste aparelho.');
    } finally {
      clearTimeout(timeout);
      request.current = null;
      setReadingId('');
      setProcessing(false);
      busy.current = false;
    }
  };

  const handleStartManualEntry = async (accessKey = '') => {
    if (busy.current) return;
    if (!selectionValid) {
      onToast('Escolha uma compra ou indique que é outra compra.', 'warning');
      return;
    }
    busy.current = true;
    setProcessing(true);
    try {
      const old = linked ? await db.purchaseItems.where('purchaseId').equals(linked.id).toArray() : [];
      setActiveReceiptId(createId('rec'));
      setDestination(selected);
      setErrorMsg(null);
      setReviewData({
        supermarketName: linked?.supermarketName ?? supermarkets[0]?.name ?? '',
        cnpj: '', accessKey, purchaseDate: linked?.purchaseDate ?? todayISO(),
        totalAmount: linked && !linked.totalPending ? linked.totalAmount : 0, discountTotal: 0,
        items: old.length ? old.map(item => ({
          ...emptyReceiptRow(locationId), suggestedProductName: item.productName,
          matchedProductId: item.productId, quantity: item.quantity, unit: item.unit, totalPrice: item.totalPrice,
        })) : [emptyReceiptRow(locationId)],
        warnings: [],
      });
    } catch {
      onToast('Não foi possível carregar a compra.', 'error');
    } finally {
      setProcessing(false);
      busy.current = false;
    }
  };

  const reviewFiscal = (receipt: ParsedReceiptData) => {
    const data = applyLearnedAliases(receipt);
    for (const item of data.items) {
      if (item.matchedProductId) continue;
      const matches = products.filter(p => normalizeText(p.name) === normalizeText(item.rawName) && p.unit === item.unit);
      if (matches.length === 1) item.matchedProductId = matches[0].id;
    }
    setActiveReceiptId(createId('rec'));
    setDestination(selected);
    setReviewData(data);
    setPasted('');
    setErrorMsg(null);
    setRetryCode('');
    setPasteOpen(false);
    setVerification(false);
    onToast('Nota do DF lida. Confira os itens e o total antes de registrar.', 'info');
  };

  const importPdf = async (file: File) => {
    if (processing || busy.current || !selectionValid) return;
    setOpeningPdf(true);
    setProcessing(true);
    setErrorMsg(null);
    try {
      const { openReceiptPdf } = await import('../lib/receiptPdf.ts');
      const result = await openReceiptPdf(file);
      if (result.receipt) {
        if (retryCode && readFiscalCode(retryCode)?.key !== result.receipt.accessKey) {
          setErrorMsg('O PDF não corresponde ao QR Code. Confira a nota.');
          return;
        }
        reviewFiscal(result.receipt);
      } else if (result.images) {
        setImages(result.images);
        setPasteOpen(false);
        onToast('PDF preparado. Confira as partes e toque em Interpretar com IA.', 'info');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error && /^(Escolha|Nota muito|PDF muito)/.test(err.message)
        ? err.message : 'Não consegui abrir o PDF. Use uma nota sem senha ou fotografe o cupom.');
    } finally {
      setProcessing(false);
      setOpeningPdf(false);
    }
  };

  const goToReceipt = (code: string) => {
    const target = fiscalLink(code);
    if (!target || !navigator.onLine || images.length || document.hidden || !pdfRef.current?.isConnected) return;
    try {
      window.history.replaceState({ ...window.history.state,
        receiptReturn: { code, destination: selected, expires: Date.now() + 1800000 } }, '');
      window.location.assign(target);
    } catch { /* The explicit link remains available if navigation is blocked. */ }
  };

  const readQr = async (code: string) => {
    setQrOpen(false);
    if (busy.current || !selectionValid) return;
    const parsed = readFiscalCode(code);
    if (!parsed) return;
    if (!parsed.payload) {
      await handleStartManualEntry(parsed.key);
      return;
    }
    busy.current = true;
    setProcessing(true);
    setLookingUp(true);
    setVerification(false);
    setPasteOpen(false);
    setPasted('');
    setErrorMsg(null);
    setRetryCode('');
    try {
      if (await isReceiptAlreadyImported(parsed.key)) {
        setErrorMsg('Este cupom já foi importado. Nenhuma compra foi duplicada.');
        return;
      }
      if (!isOnline) throw new Error();
      const response = await fetch('/api/receipts/df', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }), signal: AbortSignal.timeout(22000),
      });
      const { receipt, verificationRequired } = await response.json();
      if (verificationRequired) {
        setRetryCode(code);
        setVerification(true);
        goToReceipt(code);
        return;
      }
      if (!response.ok) throw new Error();
      if (receipt?.accessKey !== parsed.key || !receipt.items?.length) throw new Error();
      reviewFiscal(receipt);
    } catch {
      setRetryCode(code);
      if (isOnline) goToReceipt(code);
      setErrorMsg(!isOnline ? 'Conecte-se para consultar a nota. Mantenha esta tela aberta ou salve fotos do cupom.'
        : 'Não consegui obter todos os itens da Receita do DF. Tente novamente ou use Fotografar para ler o cupom inteiro. Nenhuma compra foi salva.');
    } finally {
      setProcessing(false);
      setLookingUp(false);
      busy.current = false;
    }
  };

  const handleConfirmImport = async (confirmRemovals: boolean) => {
    if (busy.current || !reviewData || !activeReceiptId || !selectionValid) return;
    busy.current = true;
    setSaving(true);
    try {
      await importReceipt({ data: reviewData, receiptId: activeReceiptId, linkedPurchaseId, confirmRemovals });
      onToast(linked ? 'Compra conferida. Só as diferenças foram aplicadas.' : 'Cupom importado. Despensa atualizada.');
      onBack();
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Não foi possível salvar o cupom.', 'error');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <div ref={heading} className="space-y-4 max-w-2xl mx-auto scroll-mt-20">
      <div className="flex items-center gap-3">
        <button
          type="button" disabled={saving}
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" /> Voltar
        </button>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Registrar cupom fiscal</h1>
      </div>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
        <label htmlFor="receipt-purchase" className="text-sm font-semibold">De qual compra é o cupom?</label>
        <select
          id="receipt-purchase" value={selected} disabled={processing || saving}
          className="block w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-sm"
          onChange={e => setDestination(e.target.value)}
        >
          <option value="" disabled>Escolha uma compra</option>
          {linkedPurchaseId && !linked && (
            <option disabled value={linkedPurchaseId}>Compra indisponível ou já conferida</option>
          )}
          {available?.map(p => <option key={p.id} value={p.id}>{purchaseLabel(p)}</option>)}
          <option value={newPurchase}>É outra compra · Registrar nova</option>
        </select>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {linked ? purchaseLabel(linked) + '. O cupom atualiza a mesma compra.'
            : selected === newPurchase ? 'Será criada uma compra e os produtos entrarão na despensa.'
              : 'Se já finalizou a lista, escolha a compra correspondente para evitar duplicar o estoque.'}
        </p>
      </section>
      {readingId && <section className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950 space-y-2 text-sm">
        <p role="status" className="flex gap-2 items-center font-semibold"><Loader2 size={18} className="animate-spin"/>Lendo os produtos com IA · {seconds} s</p>
        <p>O cupom está salvo. Mantenha esta tela aberta até aparecer a revisão. A compra só será registrada após sua confirmação.</p>
        <button type="button" onClick={() => request.current?.abort()} className="underline py-2">Interromper leitura e manter cupom</button>
      </section>}
      {errorMsg && (
        <p role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </p>
      )}
      {!reviewData ? (
        <div className="space-y-4">
          {lookingUp && <p role="status" className="text-sm flex items-center gap-2"><Loader2 className="animate-spin" size={18}/>Buscando itens na Receita do DF…</p>}
          {retryCode && !images.length && !verification && <button type="button" disabled={!isOnline || processing || !selectionValid}
            onClick={() => void readQr(retryCode)} className="p-3 rounded-xl border disabled:opacity-50">Consultar QR Code novamente</button>}
          {retryCode && !images.length && <section className="rounded-2xl border border-emerald-400 p-4 space-y-3 text-sm">
            <h2 className="font-bold">{verification ? 'QR Code lido. A Receita do DF pediu uma verificação.' : 'Consultar diretamente na Receita do DF'}</h2>
            <p>Faça a verificação e baixe o PDF da nota. Se necessário, use Imprimir → Salvar como PDF. Volte aqui e selecione o arquivo baixado.</p>
            <a href={fiscalLink(retryCode)} target="_blank" rel="noopener noreferrer"
              className="block text-center rounded-xl bg-emerald-700 text-white font-semibold p-3">Abrir nota na Receita do DF ↗</a>
            {!images.length && <button type="button" disabled={processing} className="p-2 underline" onClick={() => { setRetryCode(''); setErrorMsg(null); }}>Usar outra nota</button>}
          </section>}
          {!images.length && <section hidden={lookingUp || Boolean(readingId)} className="space-y-2">
            <input type="file" accept="application/pdf,.pdf" className="hidden" ref={pdfRef}
              onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importPdf(file); }}/>
            <button type="button" disabled={processing || !selectionValid}
              onClick={() => pdfRef.current?.click()} className="w-full rounded-xl bg-emerald-700 text-white p-3 font-semibold disabled:opacity-50">
              {openingPdf ? 'Preparando PDF…' : 'Importar PDF da nota'}
            </button>
            <p className="text-xs">Até 5 páginas e 15 MB. Tentamos ler o texto no aparelho. Se for uma imagem, você escolhe se quer enviar as páginas para a IA.</p>
          </section>}
          {!lookingUp && !images.length && (pasteOpen ? <section className="rounded-xl border p-3 space-y-2">
            <label className="block text-sm font-semibold">Colar nota da Receita do DF
              <textarea value={pasted} onChange={e => setPasted(e.target.value)} maxLength={150000}
                className="mt-2 block p-3 w-full rounded-xl border bg-transparent text-base font-normal" rows={3}
                placeholder="Cole o texto completo da nota, incluindo a chave e o total"/>
            </label>
            <p className="text-xs">A leitura do texto é feita neste aparelho. Só os dados da compra confirmada entram na casa.</p>
            <div className="flex gap-2">
              <button type="button" disabled={!pasted.trim() || processing || !selectionValid} onClick={() => {
                try { reviewFiscal(readCopiedNote(pasted, readFiscalCode(retryCode)?.key)); }
                catch (err) { setErrorMsg(err instanceof Error ? err.message : 'Confira a nota.'); }
              }} className="p-3 rounded-xl bg-emerald-700 text-white disabled:opacity-50">Conferir produtos</button>
              <button type="button" className="p-3" onClick={() => { setPasteOpen(false); setPasted(''); setRetryCode(''); setErrorMsg(null); }}>Cancelar</button>
            </div>
          </section> : <button type="button" onClick={() => setPasteOpen(true)}
            className="p-3 border rounded-xl text-sm font-medium">Colar nota da Receita do DF</button>)}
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
              Use o QR Code da NFC-e do DF para buscar os itens na Receita. Ou fotografe o cupom em até 5 partes. A leitura por IA envia as fotos e os nomes dos produtos ao serviço de interpretação.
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
                disabled={processing || images.length >= 5}
                onClick={() => camRef.current?.click()}
                className="min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 cursor-pointer"
              >
                <Camera className="w-4 h-4" /> Fotografar
              </button>
              <button
                type="button"
                disabled={processing || images.length >= 5}
                onClick={() => fileRef.current?.click()}
                className="min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ImageIcon className="w-4 h-4" /> Galeria
              </button>
              <button
                type="button"
                disabled={processing || images.length > 0}
                onClick={() => selectionValid ? setQrOpen(true) : onToast('Escolha uma compra antes de ler o QR Code.', 'warning')}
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
                        disabled={processing}
                        onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                        className="absolute top-1 right-1 rounded-full bg-slate-900/75 p-1 text-white cursor-pointer"
                        aria-label="Remover foto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => processImages(true)}
                    className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    {processing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    {processing ? 'Interpretando cupom...' : isOnline ? 'Interpretar com IA' : 'Salvar para processar depois'}
                  </button>
                  {isOnline && (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => processImages(false)}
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
              disabled={processing}
              onClick={() => handleStartManualEntry()}
              className="w-full min-h-[42px] rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              Ou digitar compra manualmente
            </button>
          </div>


          {pending.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cupons aguardando conclusão ({pending.length})
              </h2>
              {pending.map(rec => {
                const order = available?.find(p => p.id === rec.linkedPurchaseId);
                return (
                  <div key={rec.id} className="flex flex-wrap items-center justify-between gap-3 py-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="min-w-0 grow">
                      <p className="text-sm font-medium">{rec.images.length} {rec.images.length === 1 ? 'imagem' : 'imagens'} · {formatDateBR(rec.createdAt)}</p>
                      <p className="text-xs mt-1">{rec.parsedData ? 'Confira os itens para concluir.' : readingId === rec.id ? 'Leitura em andamento…' : !isOnline ? 'Conecte-se à internet para processar.' : 'Salvo, ainda sem registro da compra.'}</p>
                      {!!rec.images.length && <details className="text-sm mt-1">
                        <summary className="cursor-pointer py-2 underline">Ver imagens salvas</summary>
                        {rec.images.map((image, index) => <img key={index} loading="lazy" src={image.dataUrl} className="w-full max-w-md mt-2" alt={'Parte salva ' + (index + 1)}/>)}
                      </details>}
                      {order && <p className="text-xs text-slate-500">{purchaseLabel(order)}</p>}
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={processing || (!isOnline && !rec.parsedData)}
                        onClick={() => processImages(true, rec)}
                        className="min-h-[44px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                      >
                        {rec.parsedData ? 'Revisar' : readingId === rec.id ? 'Lendo…' : failedId === rec.id ? 'Tentar novamente' : 'Processar'}
                      </button>
                      <button
                        type="button" aria-label="Excluir cupom salvo" disabled={processing}
                        onClick={() => {
                          if (window.confirm('Excluir as fotos deste cupom?')) void db.receipts.delete(rec.id);
                        }}
                        className="min-h-[44px] px-3 text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <ReceiptReview
          key={selected}
          products={products}
          linked={linked}
          data={reviewData}
          setData={setReviewData}
          locationId={locationId}
          disabled={!selectionValid || saving}
          onCancel={() => {
            setReviewData(null);
            setActiveReceiptId(null);
          }}
          onConfirm={handleConfirmImport}
        />
      )}

      {qrOpen && <FiscalScanner onClose={() => setQrOpen(false)} onRead={readQr}/>}
    </div>
  );
}
