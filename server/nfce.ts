import { parse, type HTMLElement } from 'node-html-parser';
import type { RequestHandler } from 'express';
import { readFiscalCode } from '../src/lib/nfce.ts';
import type { ParsedReceiptData, ParsedReceiptItem, UnitCode } from '../src/types/domain.ts';

const units: Record<string, UnitCode> = {
  KG: 'kg', KGS: 'kg', K: 'kg', G: 'g', GR: 'g', LT: 'L', L: 'L', ML: 'ml',
  UN: 'un', UND: 'un', UNID: 'un', PC: 'un', PCT: 'un', CX: 'un', DZ: 'dz', M: 'm', CM: 'cm',
};
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const number = (s: string) => {
  const token = s.match(/\d[\d.,]*/)?.[0] ?? '';
  return Number(token.includes(',') ? token.replaceAll('.', '').replace(',', '.') : token);
};
const field = (r: HTMLElement, selector: string) => clean(r.querySelector(selector)?.text ?? '');

export function parseDF(html: string, key: string): ParsedReceiptData {
  const fail = () => new Error('Não foi possível conferir a nota completa da Receita do DF.');
  const page = parse(html);
  page.querySelectorAll('script, style, noscript').forEach(el => el.remove());
  const all = clean(page.structuredText).replace(/\s+:/g, ':');
  const printed = all.match(/(?:^|\D)((?:\d{4}\s*){10}\d{4})(?!\d)/)?.[1];
  if (printed?.replace(/\s/g, '') !== key || /cancelada|denegada|sem valor fiscal/i.test(all)) throw fail();
  const items: ParsedReceiptItem[] = [];
  const warnings = new Set<string>();
  const rows = page.querySelectorAll('tr');
  let columns: number[] | undefined;
  for (const row of rows) {
    const cells = row.childNodes.filter(c => /^(TD|TH)$/i.test(c.rawTagName ?? '')).map(c => clean(c.text));
    const title = field(row, '.txtTit');
    let fields: string[];
    if (title && row.querySelector('.Rqtd')) {
      fields = [title, field(row, '.Rqtd'), field(row, '.RUN').replace(/^un\.?\s*:/i, ''),
        field(row, '.RvlUnit'), field(row, '.valor')];
    } else {
      const header = [/descri|produto/i, /qtd|quantidade/i, /^un/i, /unit/i, /total/i]
        .map(pattern => cells.findIndex(s => pattern.test(s)));
      if (header[0] >= 0 && header[1] >= 0 && header[3] >= 0 && header[4] >= 0) {
        columns = header;
        continue;
      }
      const line = clean(row.structuredText);
      const compact = line.match(/^(.+?)\s*(?:qtd[e]?\.?|quantidade)\s*:\s*([\d.,]+)\s*un(?:idade)?\.?\s*:\s*(\w+)\s*(?:vl\.?|valor)\s*unit(?:ário)?\.?\s*:\s*(?:R\$\s*)?([\d.,]+)\s*(?:vl\.?|valor)\s*total\s*:?\s*(?:R\$\s*)?([\d.,]+)/i);
      if (compact) fields = compact.slice(1);
      else {
        if (!columns || cells.length <= Math.max(...columns)) continue;
        fields = columns.map(i => cells[i] ?? '');
        if (!fields[2]) fields[2] = fields[1].replace(/[\d.,\s]/g, '');
      }
    }
    const [label, qty, unitLabel, price, total] = fields;
    const rawName = clean(label.replace(/\(\s*c[oó]d(?:igo)?\.?\s*:.*$/i, ''));
    const quantity = number(qty), totalPrice = number(total), unitPrice = number(price);
    if (!rawName || ![quantity, totalPrice, unitPrice].every(n => Number.isFinite(n) && n > 0)) throw fail();
    const symbol = unitLabel.trim().toUpperCase().replace(/\./g, '');
    const unit = units[symbol];
    const uncertain = !unit || ['PCT','CX'].includes(symbol);
    if (uncertain) warnings.add('Confira as embalagens e unidades indicadas como incertas.');
    items.push({ rawName, suggestedProductName: rawName, quantity, unit: unit ?? 'un',
      unitPrice, totalPrice, discount: 0, confidence: uncertain ? 'low' : 'high' });
  }
  const count = number(all.match(/(?:qtd[e]?\.?|quantidade)\s*total de itens\s*:?\s*([\d.,]+)/i)?.[1] ?? '');
  const sumQty = items.reduce((sum, i) => sum + i.quantity, 0);
  if (!items.length || !count || (count !== items.length && Math.abs(sumQty - count) > 0.0001)) throw fail();
  const amount = all.match(/valor a pagar\s*:?\s*(?:R\$)?\s*:?\s*([\d.,]+)/i)
    ?? all.match(/valor total\s*:?\s*(?:R\$)?\s*:?\s*([\d.,]+)/i);
  const totalAmount = number(amount?.[1] ?? '');
  const date = all.match(/(?:emiss[aã]o|emitida em)\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!date || date[3].slice(2) + date[2] !== key.slice(2, 6) ||
      !(totalAmount > 0) || !Number.isFinite(totalAmount)) throw fail();
  const supermarketName = field(page, '#u20') || field(page, '.txtTopo') ||
    page.structuredText.split('\n').map(clean).filter(Boolean).find((_, i, lines) => /^CNPJ\s*:/i.test(lines[i+1] ?? '')) || '';
  if (!supermarketName) warnings.add('Informe o nome do mercado.');
  return { supermarketName: supermarketName.slice(0,150), cnpj: key.slice(6,20), accessKey: key,
    purchaseDate: date[3] + '-' + date[2] + '-' + date[1], totalAmount, items, warnings: [...warnings] };
}

export class VerificationRequired extends Error {}

// Only the official DF viewer receives the fiscal payload. No arbitrary URL, cookies or redirects.
export async function consultDF(code: string, send = fetch) {
  const data = readFiscalCode(code);
  if (!data?.payload) throw new Error('Código inválido');
  const base = 'https://ww1.receita.fazenda.df.gov.br/DecVisualizador/';
  const signal = AbortSignal.timeout(15000);
  let url = new URL('nfce/qrcode?p=' + encodeURIComponent(data.payload), base);
  for (let hop = 0; hop < 4; hop++) {
    const result = await send(url, { redirect: 'manual', signal, headers: { Accept: 'text/html' } });
    const next = result.headers.get('location');
    if (next && result.status >= 300 && result.status < 400) {
      await result.body?.cancel();
      url = new URL(next, url);
      if (url.href.startsWith(base) && /\/captcha\b/i.test(url.pathname)) throw new VerificationRequired();
      if (url.href.startsWith(base) && !/\/Error\//i.test(url.pathname)) continue;
      break;
    }
    if (!result.ok || !result.body || !result.headers.get('content-type')?.includes('text/html')) break;
    const reader = result.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 2_000_000) throw new Error('Cupom muito grande');
        chunks.push(part.value);
      }
    } finally { await reader.cancel(); }
    const html = Buffer.concat(chunks).toString('utf8');
    if (/<title[^>]*>\s*captcha\b/i.test(html)) throw new VerificationRequired();
    return parseDF(html, data.key);
  }
  throw new Error('Consulta indisponível');
}

let active = 0;
export const readDF: RequestHandler = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const code = req.body?.code;
  if (typeof code !== 'string' || !readFiscalCode(code)?.payload) {
    res.status(400).json({ error: 'Use o QR Code da NFC-e do Distrito Federal.' });
    return;
  }
  if (active >= 6) {
    res.sendStatus(429);
    return;
  }
  active++;
  try {
    res.json({ receipt: await consultDF(code) });
  } catch (error) {
    if (error instanceof VerificationRequired) {
      res.status(422).json({ verificationRequired: true, error: 'A Receita do DF pediu uma verificação no navegador.' });
      return;
    }
    res.status(422).json({ error: 'A Receita do DF não retornou uma nota completa. Tente novamente ou fotografe o cupom inteiro.' });
  } finally { active--; }
};
