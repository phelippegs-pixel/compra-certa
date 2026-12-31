import { useEffect, useRef, useState } from 'react';
import { Camera, Image as Picture, X } from 'lucide-react';
import { readFiscalCode } from '../lib/nfce.ts';

async function decode(source: HTMLVideoElement | ImageBitmap, max: number, center = false) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return;
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  // Downscaling a full HD frame can erase the individual squares of a printed QR.
  const side = Math.min(width, height, max);
  const w = center ? side : width;
  const h = center ? side : height;
  const ratio = Math.min(1, max / Math.max(w, h));
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, Math.floor((width - w) / 2), Math.floor((height - h) / 2), w, h, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data;
}

export function FiscalScanner({ onClose, onRead }: { onClose: () => void; onRead: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(true);
  const [manual, setManual] = useState('');
  const [reading, setReading] = useState(false);
  const [hint, setHint] = useState(false);
  const finished = useRef(false);
  const submit = (raw: string) => {
    if (finished.current) return;
    if (!readFiscalCode(raw)) {
      setError('Use o QR Code da nota do DF. Para outro estado, volte e fotografe o cupom inteiro.');
      return;
    }
    finished.current = true;
    onRead(raw.trim());
  };
  // Household synchronization re-renders the parent while the camera is active.
  const callback = useRef(submit);
  useEffect(() => { callback.current = submit; });
  useEffect(() => {
    if (!camera) return;
    let closed = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let helpTimer: ReturnType<typeof setTimeout>;
    setHint(false);
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (closed || !video.current) return stop();
        const player = video.current;
        player.srcObject = stream;
        await player.play();
        if (closed) return;
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities?.() as (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (caps?.focusMode?.includes('continuous')) {
          void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        }
        let native: InstanceType<NonNullable<Window['BarcodeDetector']>> | undefined;
        try {
          if (window.BarcodeDetector) native = new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch { /* The browser may support only linear barcodes. */ }
        helpTimer = setTimeout(() => { if (!closed) setHint(true); }, 4500);
        let frame = 0;
        let detecting = false;
        const scan = async () => {
          if (closed || finished.current) return;
          // Run both readers independently. A missing or stalled native service
          // must not prevent the local decoder from scanning subsequent frames.
          if (native && !detecting && player.readyState >= 2) {
            detecting = true;
            const detector = native;
            void Promise.resolve().then(() => detector.detect(player)).then(codes => {
              if (closed || finished.current) return;
              const match = codes.find(c => readFiscalCode(c.rawValue)?.payload);
              if (match) callback.current(match.rawValue);
            }).catch(() => { native = undefined; }).finally(() => { detecting = false; });
          }
          try {
            const crop = frame++ % 3 !== 2;
            const value = await decode(player, crop ? 760 : 1100, crop);
            if (!closed && value && !finished.current) callback.current(value);
          } catch {
            if (!closed) setError('Não foi possível ler a imagem. Cole o link ou fotografe o cupom completo na tela anterior.');
          }
          if (!closed && !finished.current) timer = setTimeout(scan, 280);
        };
        void scan();
      } catch {
        if (!closed) {
          setCamera(false);
          setError('Câmera indisponível. Permita o acesso à câmera ou escolha uma imagem do QR Code.');
        }
      }
    };
    void start();
    return () => { closed = true; clearTimeout(timer); clearTimeout(helpTimer); stop(); };
  }, [camera]);

  const fromFile = async (file: File) => {
    setCamera(false);
    setReading(true);
    setError('');
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
      const result = await decode(bitmap, 1920) || await decode(bitmap, 1100, true);
      if (!result) throw new Error();
      callback.current(result);
    } catch {
      setError('Não consegui ler. Recorte a foto perto do QR Code, deixando a borda branca.');
    } finally { bitmap?.close(); setReading(false); }
  };

  return <div className="fixed inset-0 z-[80] bg-slate-950/60 flex items-end sm:items-center justify-center sm:p-4">
    <section role="dialog" aria-modal="true" aria-label="Ler QR Code do cupom"
      className="max-h-[95dvh] overflow-y-auto w-full max-w-md bg-white dark:bg-slate-900 p-5 rounded-t-3xl sm:rounded-2xl space-y-3">
      <div className="flex justify-between items-center">
        <h2 className="font-bold">QR Code do cupom · DF</h2>
        <button type="button" className="p-3" aria-label="Fechar leitor" onClick={() => { finished.current = true; onClose(); }}><X size={20}/></button>
      </div>
      <p className="text-sm">Enquadre o código inteiro. Se a consulta falhar, o site da Receita do DF será aberto para você baixar o PDF e voltar ao app.</p>
      {camera && <>
        <div className="relative mx-auto w-full max-w-[36dvh] aspect-square overflow-hidden rounded-xl bg-black">
          <video ref={video} playsInline muted autoPlay className="w-full h-full object-cover" />
          <div aria-hidden="true" className="absolute inset-[16%] rounded-xl border-2 border-emerald-400 shadow-[0_0_0_999px_rgba(0,0,0,0.28)]"/>
        </div>
        <p role="status" className="text-sm font-medium text-emerald-800 dark:text-emerald-300">
          {hint ? 'Aproxime até o código preencher a moldura. Se ficar borrado, afaste um pouco e evite reflexos.' : 'Procurando QR Code no centro da imagem…'}
        </p>
      </>}
      {error && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{error}</p>}
      <label className="flex items-center gap-2 justify-center p-3 border rounded-xl cursor-pointer">
        <Picture size={18}/>{reading ? 'Lendo imagem…' : 'Escolher foto do QR Code'}
        <input type="file" accept="image/*" className="sr-only" disabled={reading} onChange={e => {
          const file = e.target.files?.[0];
          if (file) void fromFile(file);
          e.target.value = '';
        }}/>
      </label>
      {!camera && !reading && <button type="button" className="flex items-center gap-2 p-2 text-sm" onClick={() => { setCamera(true); setError(''); }}><Camera size={16}/>Tentar câmera novamente</button>}
      <form onSubmit={e => { e.preventDefault(); submit(manual); }} className="space-y-2">
        <label className="block text-sm">Ou cole o link do QR Code
          <input type="text" autoComplete="off" spellCheck={false} value={manual} onChange={e => { setManual(e.target.value); if (e.target.value) setCamera(false); }}
            placeholder="Link da nota ou chave de 44 dígitos" className="w-full mt-1 p-3 rounded-xl border bg-transparent"/>
        </label>
        <button type="submit" disabled={!manual.trim() || reading} className="w-full rounded-xl bg-emerald-700 text-white disabled:opacity-40 p-3">Continuar</button>
        <p className="text-xs">A chave digitada sozinha serve para identificar a nota. Para buscar os itens, use o link completo.</p>
      </form>
    </section>
  </div>;
}
