import { db } from './database.ts';
import {
  mergeHousehold, rowKey, same, sharedTables, validSnapshot,
  type HouseholdState, type Resolution, type Revision, type Snapshot, type Row,
} from '../lib/household.ts';

const localPreferences = ['theme', 'lastOfflineReadyAt', 'lastSyncAt', 'cloudSyncEnabled', 'firebaseProjectId'];
const tables = () => sharedTables.map(name => db.table(name));

export async function readHouse(): Promise<Snapshot> {
  return db.transaction('r', tables(), async () => {
    const data = {} as Snapshot;
    await Promise.all(sharedTables.map(async name => { data[name] = await db.table(name).toArray(); }));
    for (const settings of data.settings) for (const field of localPreferences) delete settings[field];
    // JSON drops undefined optional fields, as does the network.
    return JSON.parse(JSON.stringify(data));
  });
}

// Only write changed records. A remote refresh must not reset editor state or the local theme.
async function applySnapshot(before: Snapshot, after: Snapshot) {
  if (!validSnapshot(after)) throw new Error('Base inválida. Os dados locais foram preservados.');
  const prefs = (await db.settings.get('main')) as unknown as Row;
  for (const name of sharedTables) {
    const next = new Set(after[name].map(r => rowKey(name, r)));
    const old = new Map(before[name].map(r => [rowKey(name, r), r]));
    const remove = [...old.keys()].filter(id => !next.has(id));
    const put = after[name].filter(row => !same(row, old.get(rowKey(name, row)))).map(row => {
      if (name !== 'settings') return row;
      const settings = { ...row };
      for (const field of localPreferences) settings[field] = prefs?.[field];
      return settings;
    });
    if (remove.length) await db.table(name).bulkDelete(remove);
    if (put.length) await db.table(name).bulkPut(put);
  }
}

const url = '/api/household';
async function request(method: 'GET' | 'POST' | 'PUT', code = '', revision = 0, data?: Snapshot) {
  const headers = new Headers();
  if (code) headers.set('Authorization', 'Bearer ' + code);
  if (revision) headers.set('X-House-Revision', String(revision));
  if (data) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    method, headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
    body: data ? JSON.stringify({ revision, data }) : undefined,
  });
  if (response.status === 204) return null;
  if (response.status === 409) throw new Error('A casa mudou durante o envio. Tentando novamente.');
  if (response.status === 404 || response.status === 401) throw new Error('Código de casa inválido ou indisponível neste servidor.');
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('Abra o aplicativo no servidor do Compra Certa para compartilhar.');
  }
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'Falha na sincronização. Seus dados continuam neste aparelho.');
  if (!Number.isSafeInteger(value.revision) || value.revision <= 0 ||
      (method === 'GET' && !validSnapshot(value.data))) throw new Error('Resposta da casa inválida.');
  return value as Revision & { code?: string };
}

export async function connectHouse(invite?: string) {
  if (invite !== undefined && !/^[a-zA-Z0-9_-]{32}$/.test(invite)) throw new Error('Cole o código de 32 caracteres da casa.');
  const before = await readHouse();
  const result = invite ? await request('GET', invite) : await request('POST', '', 0, before);
  const code = invite || result?.code;
  if (!result || !code) throw new Error('Não foi possível conectar à casa.');
  await db.transaction('rw', db.tables, async () => {
    if (await db.household.get('main')) throw new Error('Este aparelho já está conectado.');
    if (invite) {
      if (!same(before, await readHouse())) throw new Error('Dados locais alterados. Tente conectar novamente.');
      await applySnapshot(before, result.data);
    }
    await db.household.put({
      id: 'main', code, base: invite ? result.data : before, revision: result.revision,
      lastSyncAt: new Date().toISOString(), beforeJoining: invite ? before : undefined,
    });
    await db.pendingSyncOps.clear();
  });
}

export interface Divergence {
  revision: number;
  conflicts: string[];
  whole: boolean;
  local: Snapshot;
  remote: Snapshot;
}

export async function syncHouse(choice?: { previous: Divergence; prefer: Resolution }): Promise<Divergence | null> {
  const link = await db.household.get('main');
  if (!link) return null;
  const latest = await request('GET', link.code, link.revision);
  const remote = latest?.data ?? link.base;
  let revision = latest?.revision ?? link.revision;
  // Another tab may have disconnected or joined a different house during the GET.
  const local = await db.transaction('r', db.tables, async () => {
    const current = await db.household.get('main');
    if (current?.code === link.code && current.revision === link.revision) return readHouse();
  });
  if (!local) return null;
  if (!latest && same(local, link.base)) return null;
  // A decision only applies to the revisions the person actually reviewed.
  const prefer = choice?.previous.revision === revision && same(local, choice.previous.local) ? choice.prefer : undefined;
  const { data, conflicts, whole } = mergeHousehold(link.base, local, remote, prefer);
  if (conflicts.length && !prefer) return { revision, conflicts, whole, local, remote };
  if (!same(data, remote)) {
    const result = await request('PUT', link.code, revision, data);
    if (!result) throw new Error('Falha ao atualizar a casa.');
    revision = result.revision;
  }
  if (revision === link.revision && same(data, local)) return null;
  await db.transaction('rw', db.tables, async () => {
    const current = await db.household.get('main');
    if (current?.code !== link.code || current.revision !== link.revision) return;
    const now = await readHouse();
    if (!same(now, local)) {
      // Edits during network I/O are retried on top of the acknowledged data.
      if (!same(data, local)) return;
    } else {
      await applySnapshot(local, data);
      await db.pendingSyncOps.clear();
    }
    const next: HouseholdState = { ...current, base: data, revision, lastSyncAt: new Date().toISOString() };
    await db.household.put(next);
  });
  return null;
}

export function exportSnapshot(data: Snapshot, suffix: string) {
  const blob = new Blob([JSON.stringify({ app: 'Compra Certa', version: 1, data })], { type: 'application/json' });
  const a = document.createElement('a');
  a.download = 'compra-certa-' + suffix + '.json';
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
