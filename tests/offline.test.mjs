import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectOfflineShell, shellAssets } from '../src/lib/offline.ts';
import { prepareAppForOfflineMarket } from '../src/hooks/usePWA.ts';
import { db, ensureDbInitialized } from '../src/db/database.ts';

const scope = 'https://app.example/';
const html = '<script type="module" src="/assets/index-A.js"></script>' +
  '<link href="/assets/index-B.css" rel="stylesheet">' +
  '<link rel="modulepreload" href="/assets/shared-C.js">';
const live = shellAssets(html, scope);

function environment() {
  const controller = { scriptURL: scope + 'sw.js', state: 'activated' };
  const registration = { active: controller, scope };
  const workers = { controller, getRegistration: async () => registration };
  const entries = new Map([
    ['index.html?__WB_REVISION__=current', [html, 'text/html;charset=utf-8']],
    ['assets/index-A.js', ['import("./chunk-D.js")', 'text/javascript']],
    ['assets/index-B.css', ['body{color:#111}', 'text/css']],
    ['assets/shared-C.js', ['export const x=1', 'application/javascript']],
    ['assets/chunk-D.js', ['export const value=2', 'application/javascript']],
    ['icon.svg', ['<svg/>', 'image/svg+xml']],
  ]);
  const storage = {
    keys: async () => ['workbox-precache-v2-' + scope],
    open: async () => ({
      keys: async () => [...entries.keys()].map((key) => new Request(scope + key)),
      match: async (request) => {
        const [body, mime] = entries.get(request.url.slice(scope.length));
        return new Response(body, { headers: { 'Content-Type': mime } });
      },
    }),
  };
  return { workers, registration, storage, entries };
}

test('o serviço deve estar ativo e controlando a página no escopo do app', async () => {
  const { workers, registration, storage } = environment();
  assert.equal(live.length, 3);
  assert.deepEqual(await inspectOfflineShell(workers, storage, live), { serviceWorker: true, cacheReady: true });
  workers.controller.state = 'activating';
  assert.equal((await inspectOfflineShell(workers, storage, live)).serviceWorker, false);
  workers.controller.state = 'activated';
  registration.active = null;
  assert.equal((await inspectOfflineShell(workers, storage, live)).serviceWorker, false);
  workers.controller = null;
  assert.equal((await inspectOfflineShell(workers, storage, live)).serviceWorker, false);
});

test('um ícone, uma versão anterior, arquivos de outro cache ou recursos ausentes não bastam', async () => {
  for (const key of ['index.html?__WB_REVISION__=current', 'assets/index-A.js', 'assets/shared-C.js',
    'assets/chunk-D.js', 'assets/index-B.css']) {
    const { workers, storage, entries } = environment();
    entries.delete(key);
    assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false, key);
  }
  const { workers, storage, entries } = environment();
  entries.set('index.html?__WB_REVISION__=current', [html.replace('index-A.js', 'index-OLD.js'), 'text/html']);
  assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false);
  entries.set('index.html?__WB_REVISION__=current', [html, 'text/html']);
  storage.keys = async () => ['compra-certa-core-v1', 'workbox-precache-v2-https://other.example/'];
  assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false);
});

test('rejeita JavaScript vazio ou substituído por HTML e a troca do controlador durante a verificação', async () => {
  const { workers, storage, entries } = environment();
  entries.set('assets/index-A.js', ['', 'application/javascript']);
  assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false);
  entries.set('assets/index-A.js', [html, 'text/html']);
  assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false);
  entries.set('assets/index-A.js', ['export const x=1', 'application/javascript']);
  const keys = storage.keys;
  storage.keys = async () => { workers.controller = null; return keys(); };
  assert.equal((await inspectOfflineShell(workers, storage, live)).cacheReady, false);
});

test('a preparação revalida o navegador e remove um selo anterior quando só resta o ícone', async (t) => {
  const { workers, storage, entries } = environment();
  await ensureDbInitialized();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workers });
  globalThis.window = { caches: storage };
  globalThis.document = { baseURI: scope, querySelectorAll: () => [{ outerHTML: html }] };
  t.after(async () => {
    delete globalThis.document;
    delete globalThis.window;
    delete navigator.serviceWorker;
    await db.delete();
  });
  const result = await prepareAppForOfflineMarket();
  assert.equal(result.ok, true);
  assert.ok((await db.settings.get('main')).lastOfflineReadyAt);
  for (const key of entries.keys()) if (key !== 'icon.svg') entries.delete(key);
  const missing = await prepareAppForOfflineMarket();
  assert.equal(missing.ok, false);
  assert.equal(missing.checks.serviceWorker, true);
  assert.equal(missing.checks.cacheReady, false);
  assert.equal((await db.settings.get('main')).lastOfflineReadyAt, undefined);
  workers.controller = null;
  assert.equal((await prepareAppForOfflineMarket()).ok, false);
});
