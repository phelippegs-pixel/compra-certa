import { useEffect, useRef, useState } from 'react';
import { Camera, Image as Picture, X } from 'lucide-react';
import { readFiscalCode } from '../lib/nfce.ts';

async function decode(source: HTMLVideoElement | ImageBitmap, max: number) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return;
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, max / Math.max(width, height));
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data;
}

export function FiscalScanner({ onClose, onRead }: { onClose: () => void; onRead: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(true);
  const [manual, setManual] = useState('');
  const [reading, setReading] = useState(false);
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
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (closed || !video.current) return stop();
        const player = video.current;
        player.srcObject = stream;
        await player.play();
        if (closed) return;
        const scan = async () => {
          if (closed || finished.current) return;
          try {
            const value = await decode(player, 800);
            if (!closed && value) callback.current(value);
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
    return () => { closed = true; clearTimeout(timer); stop(); };
  }, [camera]);

  const fromFile = async (file: File) => {
    setCamera(false);
    setReading(true);
    setError('');
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
      const result = await decode(bitmap, 1920);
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
      <p className="text-sm">Enquadre o quadrado inteiro. O app consulta a Receita do DF e mostra os produtos antes de salvar.</p>
      {camera && <video ref={video} playsInline muted className="rounded-xl bg-black w-full max-h-[34dvh] object-contain" />}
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
