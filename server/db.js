// Per-request view of one account's records, with the small synchronous API the
// route handlers use (all / get / insert / update / remove). Changes are queued
// and written to the store in one transaction by commit(). See store.js.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

export const COLLECTIONS = ['users', 'sessions', 'resets', 'vehicles', 'mileage', 'services', 'expenses', 'reminders', 'documents', 'fuel'];

// Rows that must be found without knowing the account first.
const LOOKUP = { users: r => r.email, sessions: r => r.tokenHash, resets: r => r.tokenHash };

export function createView(store, loaded = []) {
  const data = Object.fromEntries(COLLECTIONS.map(c => [c, []]));
  for (const { collection, row } of loaded) (data[collection] ??= []).push(row);
  const pending = new Map(); // "<collection>/<id>" -> op (latest wins)
  const ownerOf = (c, r) => (c === 'users' ? r.id : r.userId);
  const put = (c, rec) => pending.set(`${c}/${rec.id}`, { op: 'put', collection: c, row: rec });
  const del = (c, rec) => pending.set(`${c}/${rec.id}`, { op: 'del', collection: c, id: rec.id });

  const db = {
    id: () => crypto.randomUUID(),
    all: (c, pred = () => true) => data[c].filter(pred),
    get: (c, pred) => data[c].find(pred),
    insert(c, row) {
      const rec = { id: db.id(), createdAt: new Date().toISOString(), ...row };
      data[c].push(rec); put(c, rec); return rec;
    },
    update(c, id, patch) {
      const rec = data[c].find(r => r.id === id);
      if (!rec) return null;
      Object.assign(rec, patch, { updatedAt: new Date().toISOString() }); put(c, rec); return rec;
    },
    remove(c, pred) {
      const gone = data[c].filter(pred);
      if (!gone.length) return 0;
      data[c] = data[c].filter(r => !gone.includes(r));
      for (const r of gone) del(c, r);
      return gone.length;
    },
    // Forget queued changes (used after deleting the whole account).
    discard() { pending.clear(); },
    async commit() {
      if (!pending.size) return;
      const ops = [...pending.values()].map(o => {
        if (o.op !== 'put') return o;
        const row = structuredClone(o.row);
        return { ...o, row, userId: ownerOf(o.collection, row), lookup: LOOKUP[o.collection]?.(row) ?? null };
      });
      pending.clear();
      await store.commit(ops);
    },
  };
  return db;
}

// `db` inside the route handlers resolves to the current request's view, so the
// handler code reads like it uses one database while staying per-account.
const als = new AsyncLocalStorage();
export const runWithView = (view, fn) => als.run(view, fn);
export const currentView = () => als.getStore();
export const scopedDb = new Proxy({}, {
  get(_, key) {
    const view = als.getStore();
    if (!view) throw new Error('No account data is loaded for this request.');
    const v = view[key];
    return typeof v === 'function' ? v.bind(view) : v;
  },
});
