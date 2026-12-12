// Email + password accounts with scrypt hashing and httpOnly session cookies.
// Kept behind small functions so it can be swapped for Supabase Auth or similar.
import crypto from 'node:crypto';

const COOKIE = 'vos_session';
const SESSION_DAYS = 30;

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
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

export function authModule(db, { secureCookies = false } = {}) {
  const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
    db.insert('sessions', { tokenHash: tokenHash(token), userId, expires: expires.toISOString() });
    res.setHeader('Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Expires=${expires.toUTCString()}${secureCookies ? '; Secure' : ''}`);
  }

  function endSession(req, res) {
    const token = readCookie(req, COOKIE);
    if (token) db.remove('sessions', s => s.tokenHash === tokenHash(token));
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
  }

  function currentUser(req) {
    const token = readCookie(req, COOKIE);
    if (!token) return null;
    const s = db.get('sessions', s => s.tokenHash === tokenHash(token));
    if (!s || new Date(s.expires) < new Date()) return null;
    return db.get('users', u => u.id === s.userId) || null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in.' });
    req.user = user;
    next();
  }

  // Basic CSRF defense on top of SameSite cookies: state-changing requests must
  // carry a custom header, which cross-site forms cannot set.
  function csrfGuard(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-Requested-With') !== 'vehicle-os') return res.status(403).json({ error: 'Bad request origin.' });
    next();
  }

  return { startSession, endSession, currentUser, requireUser, csrfGuard };
}
