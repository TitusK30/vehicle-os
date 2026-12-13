// Tiny JSON-file datastore. Good enough for a local MVP and easy to swap for
// Postgres/Supabase later: every access goes through the helpers below.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const COLLECTIONS = ['users', 'sessions', 'vehicles', 'mileage', 'services', 'expenses', 'reminders', 'documents', 'fuel'];

export function createDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  let data = {};
  if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const c of COLLECTIONS) data[c] ??= [];

  let timer = null;
  const flush = () => {
    timer = null;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  };
  const save = () => { if (!timer) timer = setTimeout(flush, 20); };

  const db = {
    id: () => crypto.randomUUID(),
    all: (c, pred = () => true) => data[c].filter(pred),
    get: (c, pred) => data[c].find(pred),
    insert(c, row) {
      const rec = { id: db.id(), createdAt: new Date().toISOString(), ...row };
      data[c].push(rec); save(); return rec;
    },
    update(c, id, patch) {
      const rec = data[c].find(r => r.id === id);
      if (!rec) return null;
      Object.assign(rec, patch, { updatedAt: new Date().toISOString() }); save(); return rec;
    },
    remove(c, pred) {
      const before = data[c].length;
      data[c] = data[c].filter(r => !pred(r));
      if (data[c].length !== before) save();
      return before - data[c].length;
    },
    flush: () => { if (timer) { clearTimeout(timer); flush(); } },
  };
  return db;
}
