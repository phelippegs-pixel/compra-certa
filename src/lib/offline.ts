/** Vite emits same-origin script and stylesheet links in index.html. The list is
 * also taken from the running document to avoid approving a previous build. */
export function shellAssets(markup: string, scope: string): string[] {
  const urls = new Set<string>();
  const origin = new URL(scope).origin;
  for (const [tag] of markup.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const script = /^<script\b/i.test(tag);
    if (!script && !/\brel\s*=\s*["'](?:stylesheet|modulepreload)["']/i.test(tag)) continue;
    const value = tag.match(script ? /\bsrc\s*=\s*["']([^"']+)["']/i : /\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!value) continue;
    const url = new URL(value, scope);
    if (url.origin === origin && /\.(?:js|css)$/i.test(url.pathname)) urls.add(url.href);
  }
  return [...urls];
}

function unversionedKey(request: Request) {
  const url = new URL(request.url);
  // Only discard the revision managed by Workbox. Vite bundle hashes must still match.
  url.searchParams.delete('__WB_REVISION__');
  return url.href;
}

async function hasCurrentBuild(
  storage: CacheStorage, scope: string, liveAssets: string[],
): Promise<boolean> {
  if (!liveAssets.some((url) => new URL(url).pathname.endsWith('.js')) ||
      !liveAssets.some((url) => new URL(url).pathname.endsWith('.css'))) return false;

  // Workbox 7's default scoped precache. Never combine entries from separate caches.
  const precache = 'workbox-precache-v2-' + scope;
  if (!(await storage.keys()).includes(precache)) return false;
  const cache = await storage.open(precache);
  const entries = new Map<string, Request>();
  const indexUrl = new URL('index.html', scope).href;
  for (const key of await cache.keys()) {
    const url = unversionedKey(key);
    // Two index revisions may coexist while a new worker is installing.
    if (url === indexUrl && entries.has(url)) return false;
    entries.set(url, key);
  }
  const indexKey = entries.get(indexUrl);
  if (!indexKey) return false;
  const index = await cache.match(indexKey);
  if (!index?.ok || !index.headers.get('content-type')?.includes('text/html')) return false;
  const markup = await index.text();
  const bundled = shellAssets(markup, scope);
  if (!bundled.some((url) => new URL(url).pathname.endsWith('.js')) ||
      !bundled.some((url) => new URL(url).pathname.endsWith('.css')) ||
      bundled.some((url) => !liveAssets.includes(url))) return false;

  const pending = new Set(liveAssets);
  for (const url of pending) {
    const key = entries.get(url);
    if (!key) return false;
    const response = await cache.match(key);
    if (!response?.ok) return false;
    const mime = response.headers.get('content-type') ?? '';
    const style = new URL(url).pathname.endsWith('.css');
    if (style ? !mime.includes('text/css') : !/(?:java|ecma)script/i.test(mime)) return false;
    const body = await response.text();
    if (!body.trim()) return false;
    if (!style) {
      // Include Vite's split entry chunks, even if the action that needs one has not run yet.
      for (const [, path] of body.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.js)["']/g)) {
        pending.add(new URL(path, url).href);
      }
    }
  }
  return true;
}

export async function inspectOfflineShell(
  workers: ServiceWorkerContainer | undefined, storage: CacheStorage | undefined, liveAssets: string[],
) {
  const checks = { serviceWorker: false, cacheReady: false };
  try {
    const controller = workers?.controller;
    if (!workers || !controller || controller.state !== 'activated') return checks;
    const registration = await workers.getRegistration();
    if (!registration || registration.active !== controller ||
        controller.scriptURL !== new URL('sw.js', registration.scope).href) return checks;
    checks.serviceWorker = true;
    if (!storage) return checks;
    checks.cacheReady = await hasCurrentBuild(storage, registration.scope, liveAssets);
    if (workers.controller !== controller || registration.active !== controller) {
      checks.serviceWorker = checks.cacheReady = false;
    }
  } catch {
    // Cache access may be denied by the browser or invalidated during an update.
    checks.cacheReady = false;
  }
  return checks;
}
