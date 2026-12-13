// Persistence for Vehicle OS.
//
// Every record belongs to exactly one account (`userId`; a user row owns itself).
// Each API request loads that account's rows into a small in-memory view with a
// synchronous API (see db.js), the handlers work on the view, and the changes
// are written back in one transaction before the response goes out. That keeps
// the request handlers simple and makes per-account privacy structural: a
// request can only ever see the signed-in account's rows.
//
// Two drivers share one interface:
//   - postgres: used when DATABASE_URL is set (production, e.g. Supabase)
//   - file:     a JSON file in DATA_DIR, for local development and tests
//
// Interface:
//   init()                         create tables / folders
//   loadUser(userId)               -> [{ collection, row }]
//   findByLookup(collection, key)  -> row | null   (users by email, sessions by token hash)
//   commit(ops)                    apply [{ op: 'put'|'del', collection, row|id, userId, lookup }]
//   deleteUser(userId)             remove every row and file of an account
//   getSetting(key) / setSetting(key, value)
//   putFile(key, buffer, mime) / getFile(key) -> Buffer | null / removeFiles(keys)
//   close()
import fs from 'node:fs';
import path from 'node:path';

export function createStore({ databaseUrl = process.env.DATABASE_URL, dataDir } = {}) {
  return databaseUrl ? postgresStore(databaseUrl) : fileStore(dataDir);
}

// ---------- local JSON file ----------
function fileStore(dataDir) {
  const file = path.join(dataDir, 'store.json');
  const fileDir = path.join(dataDir, 'uploads');
  let data = { records: {}, settings: {} }; // records: { "<collection>/<id>": { collection, userId, lookup, row } }
  let timer = null;
  const flush = () => {
    timer = null;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  };
  const save = () => { if (!timer) timer = setTimeout(flush, 20); };
  const clone = v => structuredClone(v);
  const safeKey = k => String(k).replace(/[^\w.-]/g, '_');

  return {
    kind: 'file',
    async init() {
      fs.mkdirSync(fileDir, { recursive: true });
      if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
    },
    async loadUser(userId) {
      return Object.values(data.records).filter(r => r.userId === userId).map(r => ({ collection: r.collection, row: clone(r.row) }));
    },
    async findByLookup(collection, lookup) {
      const hit = Object.values(data.records).find(r => r.collection === collection && r.lookup === lookup);
      return hit ? clone(hit.row) : null;
    },
    async commit(ops) {
      // Check uniqueness first so a failed commit changes nothing (like a transaction).
      for (const o of ops) {
        if (o.op !== 'put' || o.lookup == null) continue;
        const clash = Object.entries(data.records).find(([k, r]) => r.collection === o.collection && r.lookup === o.lookup && k !== `${o.collection}/${o.row.id}`);
        if (clash) throw Object.assign(new Error('duplicate'), { code: 'DUPLICATE' });
      }
      for (const o of ops) {
        const k = `${o.collection}/${o.op === 'put' ? o.row.id : o.id}`;
        if (o.op === 'put') data.records[k] = { collection: o.collection, userId: o.userId, lookup: o.lookup ?? null, row: clone(o.row) };
        else delete data.records[k];
      }
      if (ops.length) save();
    },
    async deleteUser(userId) {
      for (const [k, r] of Object.entries(data.records)) if (r.userId === userId) delete data.records[k];
      save();
    },
    async getSetting(key) { return data.settings[key] ?? null; },
    async setSetting(key, value) { data.settings[key] = value; save(); },
    async putFile(key, buffer) { fs.writeFileSync(path.join(fileDir, safeKey(key)), buffer, { mode: 0o600 }); },
    async getFile(key) { try { return fs.readFileSync(path.join(fileDir, safeKey(key))); } catch { return null; } },
    async removeFiles(keys) { for (const k of keys) { try { fs.unlinkSync(path.join(fileDir, safeKey(k))); } catch { /* gone */ } } },
    async close() { if (timer) { clearTimeout(timer); flush(); } },
  };
}

// ---------- Postgres (Supabase or any Postgres 13+) ----------
function postgresStore(databaseUrl) {
  let pool;
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(databaseUrl) || /host=\/|@\/|%2F/.test(databaseUrl);
  // Tables live in their own schema, which Supabase does not expose through its
  // public REST API; row level security is also switched on with no policies, so
  // only this server (connecting as the database owner) can read them.
  const SCHEMA = `
    create schema if not exists vos;
    create table if not exists vos.records (
      collection text not null,
      id text not null,
      user_id text not null,
      lookup text,
      data jsonb not null,
      updated_at timestamptz not null default now(),
      primary key (collection, id)
    );
    create index if not exists records_user_idx on vos.records (user_id);
    create unique index if not exists records_lookup_idx on vos.records (collection, lookup) where lookup is not null;
    create table if not exists vos.files (
      key text primary key,
      user_id text not null,
      mime text,
      bytes bytea not null,
      created_at timestamptz not null default now()
    );
    create index if not exists files_user_idx on vos.files (user_id);
    create table if not exists vos.settings (key text primary key, value jsonb not null);
    alter table vos.records enable row level security;
    alter table vos.files enable row level security;
    alter table vos.settings enable row level security;
  `;
  const q = (text, params) => pool.query(text, params);
  const userOfKey = key => String(key).split('/')[0];

  return {
    kind: 'postgres',
    async init() {
      const { default: pg } = await import('pg');
      // Hosted Postgres needs TLS. Supabase's pooler certificate is signed by its
      // own CA, so the connection is encrypted without verifying the chain.
      pool = new pg.Pool({
        connectionString: databaseUrl.replace(/[?&]sslmode=[^&]*/, ''),
        ssl: local ? false : { rejectUnauthorized: false },
        max: Number(process.env.DATABASE_POOL_SIZE) || 5,
        idleTimeoutMillis: 30_000,
      });
      pool.on('error', e => console.error('[db] idle client error:', e.message));
      await q(SCHEMA);
    },
    async loadUser(userId) {
      const { rows } = await q('select collection, data from vos.records where user_id = $1', [userId]);
      return rows.map(r => ({ collection: r.collection, row: r.data }));
    },
    async findByLookup(collection, lookup) {
      const { rows } = await q('select data from vos.records where collection = $1 and lookup = $2', [collection, lookup]);
      return rows[0]?.data ?? null;
    },
    async commit(ops) {
      if (!ops.length) return;
      const client = await pool.connect();
      try {
        await client.query('begin');
        for (const o of ops) {
          if (o.op === 'put') {
            await client.query(
              `insert into vos.records (collection, id, user_id, lookup, data) values ($1, $2, $3, $4, $5)
               on conflict (collection, id) do update set lookup = excluded.lookup, data = excluded.data, updated_at = now()`,
              [o.collection, o.row.id, o.userId, o.lookup ?? null, o.row]);
          } else {
            await client.query('delete from vos.records where collection = $1 and id = $2', [o.collection, o.id]);
          }
        }
        await client.query('commit');
      } catch (e) {
        await client.query('rollback').catch(() => {});
        if (e.code === '23505') throw Object.assign(new Error('duplicate'), { code: 'DUPLICATE' });
        throw e;
      } finally { client.release(); }
    },
    async deleteUser(userId) {
      await q('delete from vos.records where user_id = $1', [userId]);
      await q('delete from vos.files where user_id = $1', [userId]);
    },
    async getSetting(key) {
      const { rows } = await q('select value from vos.settings where key = $1', [key]);
      return rows[0]?.value ?? null;
    },
    async setSetting(key, value) {
      await q('insert into vos.settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, JSON.stringify(value)]);
    },
    // File keys are "<userId>/<fileId>", so a file is always tied to its owner.
    async putFile(key, buffer, mime) {
      await q('insert into vos.files (key, user_id, mime, bytes) values ($1, $2, $3, $4) on conflict (key) do update set bytes = excluded.bytes, mime = excluded.mime',
        [key, userOfKey(key), mime, buffer]);
    },
    async getFile(key) {
      const { rows } = await q('select bytes from vos.files where key = $1', [key]);
      return rows[0]?.bytes ?? null;
    },
    async removeFiles(keys) { if (keys.length) await q('delete from vos.files where key = any($1)', [keys]); },
    async close() { await pool?.end(); },
  };
}
