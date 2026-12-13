// Email + password accounts with scrypt hashing and httpOnly session cookies.
// Sessions are stored as hashed tokens, so a database leak can't be replayed
// as a login.
import crypto from 'node:crypto';
import { createView, runWithView, currentView } from './db.js';

const COOKIE = 'vos_session';
const SESSION_DAYS = 30;
export const tokenHash = t => crypto.createHash('sha256').update(String(t)).digest('hex');

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function authModule(store, { secureCookies = false } = {}) {
  const cookieTail = `HttpOnly; Path=/; SameSite=Lax${secureCookies ? '; Secure' : ''}`;

  // Loads the signed-in account's records for this request and writes any
  // changes back before the response is sent.
  async function loadRequest(req, res, next) {
    let view = createView(store);
    const token = readCookie(req, COOKIE);
    if (token) {
      const s = await store.findByLookup('sessions', tokenHash(token));
      if (s && new Date(s.expires) > new Date()) {
        view = createView(store, await store.loadUser(s.userId));
        req.user = view.get('users', u => u.id === s.userId) || null;
      }
    }
    req.db = view;
    const send = res.send.bind(res);
    let done = false;
    res.send = body => {
      if (done) return send(body);
      done = true;
      view.commit().then(() => send(body), err => {
        console.error('[db] commit failed:', err);
        const dup = err.code === 'DUPLICATE';
        res.status(dup ? 409 : 500).type('json');
        send(JSON.stringify({ error: dup ? 'That already exists.' : 'Something went wrong saving your changes. Please try again.' }));
      });
      return res;
    };
    runWithView(view, next);
  }

  function startSession(res, userId) {
    const db = currentView();
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
    db.remove('sessions', s => s.userId === userId && new Date(s.expires) < new Date());
    db.insert('sessions', { tokenHash: tokenHash(token), userId, expires: expires.toISOString() });
    res.append('Set-Cookie', `${COOKIE}=${token}; ${cookieTail}; Expires=${expires.toUTCString()}`);
  }

  function endSession(req, res) {
    const token = readCookie(req, COOKIE);
    if (token) currentView().remove('sessions', s => s.tokenHash === tokenHash(token));
    res.append('Set-Cookie', `${COOKIE}=; ${cookieTail}; Max-Age=0`);
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    next();
  }

  // Basic CSRF defense on top of SameSite cookies: state-changing requests must
  // carry a custom header, which cross-site forms cannot set.
  function csrfGuard(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-Requested-With') !== 'vehicle-os') return res.status(403).json({ error: 'Bad request origin.' });
    next();
  }

  return { loadRequest, startSession, endSession, requireUser, csrfGuard };
}

// Small fixed-window rate limiter (per process). Good enough to slow down
// password guessing and runaway AI use on a single server.
export function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return key => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return true; }
    h.n += 1;
    return h.n <= max;
  };
}
