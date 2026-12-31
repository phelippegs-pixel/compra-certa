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
