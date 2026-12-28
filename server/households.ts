import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { getDb, hasCloudSqlConfig } from '../src/db/index.ts';
import { compraCertaHouses } from '../src/db/schema.ts';
import { validSnapshot, type Revision, type Snapshot } from '../src/lib/household.ts';

type Store = {
  get: (id: string, known: number) => Promise<Revision | null | 'unchanged'>;
  create: (id: string, data: Snapshot) => Promise<void>;
  update: (id: string, expected: number, data: Snapshot) => Promise<boolean>;
};

export function drizzlePostgresStore(): Store {
  return {
    async get(id, known) {
      try {
        const db = getDb();
        const rows = await db
          .select({
            revision: compraCertaHouses.revision,
            payload: sql<string | null>`CASE WHEN ${compraCertaHouses.revision} <> ${known} THEN ${compraCertaHouses.payload} END`,
          })
          .from(compraCertaHouses)
          .where(eq(compraCertaHouses.id, id));
        const row = rows[0];
        if (!row) return null;
        return row.payload ? { revision: row.revision, data: JSON.parse(row.payload) } : 'unchanged';
      } catch (error) {
        console.error('Household read failed:', error);
        throw new Error('A base da casa está indisponível. As alterações continuam neste aparelho.', { cause: error });
      }
    },
    async create(id, data) {
      try {
        const db = getDb();
        await db.insert(compraCertaHouses).values({
          id,
          revision: 1,
          payload: JSON.stringify(data),
        });
      } catch (error) {
        console.error('Household create failed:', error);
        throw new Error('A base da casa está indisponível. As alterações continuam neste aparelho.', { cause: error });
      }
    },
    async update(id, expected, data) {
      try {
        const db = getDb();
        const result = await db
          .update(compraCertaHouses)
          .set({
            revision: sql`${compraCertaHouses.revision} + 1`,
            payload: JSON.stringify(data),
            updatedAt: sql`now()`,
          })
          .where(and(eq(compraCertaHouses.id, id), eq(compraCertaHouses.revision, expected)))
          .returning({ revision: compraCertaHouses.revision });
        return result.length === 1;
      } catch (error) {
        console.error('Household update failed:', error);
        throw new Error('A base da casa está indisponível. As alterações continuam neste aparelho.', { cause: error });
      }
    },
  };
}

function postgresStore(url: string): Store {
  const sqlClient = postgres(url, { max: 3, idle_timeout: 30, connect_timeout: 8 });
  let ready: Promise<unknown> | undefined;
  const init = () => ready ??= Promise.resolve(sqlClient`
    CREATE TABLE IF NOT EXISTS compra_certa_houses (
      id text PRIMARY KEY, revision integer NOT NULL, payload text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`).catch(error => { ready = undefined; throw error; });
  return {
    async get(id, known) {
      await init();
      const [row] = await sqlClient`SELECT revision, CASE WHEN revision <> ${known} THEN payload END AS payload
        FROM compra_certa_houses WHERE id = ${id}`;
      if (!row) return null;
      return row.payload ? { revision: row.revision, data: JSON.parse(row.payload) } : 'unchanged';
    },
    async create(id, data) {
      await init();
      await sqlClient`INSERT INTO compra_certa_houses (id,revision,payload) VALUES (${id},1,${JSON.stringify(data)})`;
    },
    async update(id, expected, data) {
      await init();
      const result = await sqlClient`UPDATE compra_certa_houses
        SET revision = revision + 1, payload = ${JSON.stringify(data)}, updated_at = now()
        WHERE id = ${id} AND revision = ${expected} RETURNING revision`;
      return result.length === 1;
    },
  };
}

// A single local Express process, with the directory outside the web root.
// Production with replicas uses PostgreSQL's conditional UPDATE instead.
export function directoryStore(dir: string): Store {
  const file = (id: string) => join(dir, id + '.json');
  const read = (id: string): Revision | null => {
    try { return JSON.parse(readFileSync(file(id), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };
  return {
    async get(id, known) {
      const row = read(id);
      return row?.revision === known ? 'unchanged' : row;
    },
    async create(id, data) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(file(id), JSON.stringify({ data, revision: 1 }), { flag: 'wx', mode: 0o600 });
    },
    async update(id, expected, data) {
      if (read(id)?.revision !== expected) return false;
      const tmp = file(id) + '.tmp';
      writeFileSync(tmp, JSON.stringify({ data, revision: expected + 1 }), { mode: 0o600 });
      renameSync(tmp, file(id));
      return true;
    },
  };
}

function configuredStore() {
  if (hasCloudSqlConfig()) return drizzlePostgresStore();
  if (process.env.DATABASE_URL) return postgresStore(process.env.DATABASE_URL);
  if (process.env.CC_DATA_DIR) return directoryStore(process.env.CC_DATA_DIR);
  if (process.env.NODE_ENV === 'production' || process.env.K_SERVICE) return null;
  return directoryStore(join(process.cwd(), '.compra-certa'));
}

export function householdRouter(store: Store | null = configuredStore()) {
  const router = express.Router();
  const creates = new Map<string, number>();
  // The private code acts as a bearer credential. No data or codes in URLs or logs.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!store) {
      res.status(503).json({
        error: 'A sincronização da casa não está configurada neste servidor. As alterações continuam salvas neste aparelho.',
      });
      return;
    }
    next();
  });
  router.use(express.json({ limit: '40mb' }));
  router.all('/', async (req, res) => {
    try {
      if (!store) return;
      if (!['POST', 'GET', 'PUT'].includes(req.method)) { res.sendStatus(405); return; }
      if (req.method !== 'GET' && !validSnapshot(req.body?.data)) {
        res.status(400).json({ error: 'Dados incompletos. A casa foi preservada.' }); return;
      }
      const creating = req.method === 'POST';
      if (creating) {
        const ip = req.ip ?? 'local';
        const minute = Math.floor(Date.now() / 60000);
        const key = minute + ':' + ip;
        for (const k of creates.keys()) if (!k.startsWith(minute + ':')) creates.delete(k);
        creates.set(key, (creates.get(key) ?? 0) + 1);
        if (creates.get(key)! > 5) { res.sendStatus(429); return; }
      }
      const code = creating ? randomBytes(24).toString('base64url') :
        /^Bearer ([a-zA-Z0-9_-]{32})$/.exec(req.get('authorization') ?? '')?.[1];
      if (!code) { res.sendStatus(401); return; }
      const id = createHash('sha256').update(code).digest('hex');
      if (creating) {
        await store.create(id, req.body.data);
        res.status(201).json({ code, revision: 1 });
      } else if (req.method === 'GET') {
        const result = await store.get(id, Number(req.get('X-House-Revision')) || 0);
        if (!result) res.sendStatus(404);
        else if (result === 'unchanged') res.status(204).end();
        else res.json(result);
      } else {
        const version = req.body.revision;
        if (!Number.isSafeInteger(version) || version < 1) { res.sendStatus(400); return; }
        if (!(await store.update(id, version, req.body.data))) { res.sendStatus(409); return; }
        res.json({ revision: version + 1 });
      }
    } catch {
      res.status(503).json({ error: 'A base da casa está indisponível. As alterações continuam neste aparelho.' });
    }
  });
  router.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const tooLarge = error.status === 413;
    res.status(tooLarge ? 413 : 400).json({ error: tooLarge
      ? 'A casa ultrapassou 40 MB. Exporte um backup e revise as fotos armazenadas.'
      : 'Não foi possível ler os dados da casa.' });
  });
  return router;
}
