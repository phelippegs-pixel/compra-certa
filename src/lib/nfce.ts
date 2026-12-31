import type { ParsedReceiptData, ParsedReceiptItem, UnitCode } from '../types/domain.ts';

// The server builds a fixed HTTPS destination. Never fetch a scanned address.
export function readFiscalCode(input: string) {
  const raw = input.trim();
  if (raw.length > 2048) return null;
  const plain = raw.replace(/[\s.-]/g, '');
  if (/^\d{44}$/.test(plain)) return { key: plain, payload: '' };
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const value = url.searchParams.get('p')?.replaceAll(' ', '+') ?? '';
  const key = value.split('|')[0];
  if (!/^\d{44}$/.test(key) || key.slice(20, 22) !== '65') return null;
  const isDF = key.startsWith('53') && (
    (url.hostname === 'www.fazenda.df.gov.br' && /^\/nfce\/qrcode\/?$/i.test(url.pathname)) ||
    (url.hostname === 'ww1.receita.fazenda.df.gov.br' && /^\/DecVisualizador\/nfce\/qrcode\/?$/i.test(url.pathname))
  );
  if (!isDF) return null;
  if (!/^\d{44}\|[23]\|1(?:\|[A-Za-z0-9+/=._:-]*){0,8}$/.test(value)) return null;
  return { key, payload: value };
}

export function fiscalLink(raw: string) {
  const code = readFiscalCode(raw);
  return code?.payload ? 'https://www.fazenda.df.gov.br/nfce/qrcode?p=' + encodeURIComponent(code.payload) : '';
}

const symbols = new Map<string, UnitCode>([
  ['UN','un'], ['UND','un'], ['UNID','un'], ['PC','un'], ['KG','kg'], ['KGS','kg'],
  ['G','g'], ['GR','g'], ['L','L'], ['LT','L'], ['ML','ml'], ['DZ','dz'], ['M','m'], ['CM','cm'],
]);

function decimal(s: string) {
  return Number(s.includes(',') ? s.replaceAll('.', '').replace(',', '.') : s);
}

// Interpret the visible text copied by the customer, never execute copied HTML.
// Do not retain the text, which may also contain personal or payment details.
export function readCopiedNote(text: string, expectedKey?: string): ParsedReceiptData {
  const incomplete = () => new Error('Copie a página inteira, incluindo os produtos, o total, a chave e a data de emissão.');
  if (text.length > 150000) throw incomplete();
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const all = lines.join(' ');
  const key = all.match(/(?:^|\D)(53\d{2}(?:\s*\d{4}){10})(?!\d)/)?.[1].replace(/\s/g, '');
  if (!key || key.slice(20,22) !== '65') throw incomplete();
  if (expectedKey && key !== expectedKey) throw new Error('A chave da página é diferente do QR Code. Confira a nota.');
  if (/cancelada|denegada|sem valor fiscal/i.test(all)) throw new Error('Confira a situação da nota. A compra não foi registrada.');
  const date = all.match(/emiss[aã]o\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  const count = all.match(/(?:qtd[e]?\.?|quantidade)\s*total de itens\s*:?\s*([\d.,]+)/i);
  const amount = all.match(/valor a pagar\s*:?\s*(?:R\$)?\s*:?\s*([\d.,]+)/i);
  if (!count || !amount || !date || date[3].slice(2) + date[2] !== key.slice(2,6)) throw incomplete();
  const totalAmount = decimal(amount[1]);
  const items: ParsedReceiptItem[] = [];
  const before = all.slice(0, count.index);
  const marker = /\(\s*c[oó]d(?:igo)?\.?\s*:\s*[^)]{1,65}\)/gi;
  const codes = [...before.matchAll(marker)];
  if (!codes.length || codes.length > 1000) throw incomplete();
  let end = 0;
  for (const code of codes) {
    const prefix = before.slice(end, code.index).trim();
    const start = code.index! + code[0].length;
    const fields = before.slice(start, start + 250).match(/^\s*(?:(?:qtd[e]?\.?|quantidade)\s*:?\s*)?([\d.,]+)\s*(?:(?:un\.?|unidade)\s*:\s*)?([a-z]{1,6})\.?\s*(?:(?:vl\.?|valor)\s*unit(?:ário)?\.?\s*:?\s*)?(?:R\$\s*)?([\d.,]+)\s+(?:(?:vl\.?|valor)\s*total\s*:?\s*)?(?:R\$\s*)?([\d.,]+)/i);
    if (!fields) throw incomplete();
    end = start + fields[0].length;
    // Keep the last line before the code so header and issuer details never become a product.
    const rawName = items.length ? prefix : lines.slice(0, lines.findIndex(l => /\(\s*c[oó]d(?:igo)?\.?\s*:/i.test(l)) + 1)
      .join('\n').split(/\(\s*c[oó]d(?:igo)?\.?\s*:/i)[0].trim().split('\n').pop()?.trim() ?? '';
    const quantity = decimal(fields[1]), unitPrice = decimal(fields[3]), totalPrice = decimal(fields[4]);
    if (!rawName || rawName.length > 180 || ![quantity, unitPrice, totalPrice].every(v => Number.isFinite(v) && v > 0)) throw incomplete();
    const unit = symbols.get(fields[2].toUpperCase());
    items.push({ rawName, suggestedProductName: rawName, quantity, unit: unit ?? 'un', unitPrice,
      totalPrice, discount: 0, confidence: unit ? 'high' : 'low' });
  }
  const qty = items.reduce((sum,row) => sum + row.quantity, 0);
  const expected = decimal(count[1]);
  if (!Number.isFinite(expected) || !Number.isFinite(totalAmount) || totalAmount <= 0 ||
      (items.length !== expected && Math.abs(qty - expected) > 0.0001)) throw incomplete();
  const issuer = lines.findIndex(l => /^CNPJ\s*:/i.test(l));
  const supermarketName = issuer > 0 ? lines[issuer - 1].slice(0,150) : '';
  return { accessKey: key, cnpj: key.slice(6,20), supermarketName, items, totalAmount,
    purchaseDate: date[3] + '-' + date[2] + '-' + date[1],
    warnings: ['Confira os produtos, as unidades e os descontos antes de registrar.'] };
}
