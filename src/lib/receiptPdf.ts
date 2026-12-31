import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { readCopiedNote } from './nfce.ts';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function openReceiptPdf(file: File) {
  if (file.size > 15 * 1024 * 1024) throw new Error('Escolha um PDF de até 15 MB.');
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), maxImageSize: 24000000,
    useSystemFonts: true, stopAtErrors: true });
  try {
    const doc = await task.promise;
    if (doc.numPages > 5) throw new Error('Escolha uma nota com até 5 páginas.');
    const pages = [];
    let text = '';
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      pages.push(page);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ');
      }
      text += '\n';
    }
    if (text.trim()) {
      try { return { receipt: readCopiedNote(text) }; }
      catch { /* Other layouts need visual review. Never upload automatically. */ }
    }
    const images = [];
    let size = 0;
    for (const page of pages) {
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1200 / original.width, 4.2) });
      const count = Math.ceil(viewport.height / 1600);
      if (!count || count + images.length > 5) throw new Error('Nota muito longa. Fotografe os produtos em até 5 partes.');
      // Render strips with overlap so a line split at the boundary remains legible.
      for (let i = 0; i < count; i++) {
        const start = Math.max(0, Math.floor(i * viewport.height / count) - 48);
        const end = Math.min(viewport.height, Math.ceil((i + 1) * viewport.height / count) + 48);
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(end - start);
        await page.render({ canvas, viewport, transform: [1,0,0,1,0,-start] }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        canvas.width = canvas.height = 0;
        size += dataUrl.length;
        if (size > 12000000) throw new Error('PDF muito grande para leitura. Use fotos da nota.');
        images.push({ mimeType: 'image/jpeg' as const, dataUrl, base64: dataUrl.split(',')[1] });
      }
      page.cleanup();
    }
    return { images };
  } finally { await task.destroy(); }
}
