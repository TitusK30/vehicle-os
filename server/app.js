// Vehicle OS API + static web app.
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scopedDb, createView, runWithView } from './db.js';
import { createStore } from './store.js';
import { authModule, hashPassword, verifyPassword, tokenHash, rateLimiter } from './auth.js';
import { createBilling } from './billing.js';
import { createMailer } from './mail.js';
import { pickProvider } from './ai/index.js';
import { decodeVin } from './vin.js';
import { fuelStats, spendTrend, milesPerDayOf, projectDue, remindersIcs } from './insights.js';
import {
  CATEGORIES, CATEGORY_LABELS, GUIDELINE_NOTE, seedReminders, advanceReminders, reminderState, nextDue,
} from './maintenance.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const PLANS = {
  free: { name: 'Free', price: 0, vehicles: 1, aiPerMonth: 15 },
  premium: { name: 'Premium', price: 39.99, vehicles: 5, aiPerMonth: 200 },
  family: { name: 'Family', price: 69.99, vehicles: 10, aiPerMonth: 500 },
};
const EXPENSE_CATEGORIES = ['fuel', 'maintenance', 'repair', 'insurance', 'registration', 'loan', 'parking', 'tolls', 'other'];
const ALLOWED_UPLOADS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain'];

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com", "manifest-src 'self'", "worker-src 'self'",
].join('; ');

// Builds the app. Async because the database (and Stripe, when configured) are
// set up before the first request.
export async function createApp({
  dataDir = process.env.DATA_DIR || path.join(here, '..', 'data'),
  databaseUrl = process.env.DATABASE_URL,
  store = createStore({ databaseUrl, dataDir }),
  ai = pickProvider(), vinDecoder = decodeVin,
  production = process.env.NODE_ENV === 'production',
  publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '',
  billing, stripeClient, mailer = createMailer(),
} = {}) {
  if (production && store.kind !== 'postgres') {
    throw new Error('DATABASE_URL is required in production: this host’s disk is temporary, so records would be lost on every deploy.');
  }
  await store.init();
  billing ??= createBilling({ store, plans: PLANS, publicUrl, client: stripeClient });
  try { await billing.init(); }
  catch (e) { console.error('[billing] Stripe setup failed, paid plans are unavailable until it works:', e.message); billing = { enabled: false, testMode: false, setupError: e.message }; }

  const db = scopedDb;
  const auth = authModule(store, { secureCookies: production });
  const loginLimit = rateLimiter({ windowMs: 15 * 60e3, max: 10 });
  const aiBurst = rateLimiter({ windowMs: 60e3, max: 8 });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': CSP, 'Permissions-Policy': 'camera=(self), geolocation=(), microphone=()',
    });
    if (production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  // (The host redirects http to https at its edge; HSTS above keeps browsers on https.)

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // Stripe needs the raw body to check the signature, so this comes before express.json.
  app.post('/stripe/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    if (!billing.enabled) return res.status(404).end();
    try { await billing.webhook(req.body, req.get('stripe-signature')); res.json({ received: true }); }
    catch (e) { console.error('[billing] webhook:', e.message); res.status(e.status || 500).json({ error: e.message }); }
  });

  // Where Checkout sends people back to. The plan is read from Stripe, not from the URL.
  app.get('/billing/return', async (req, res) => {
    if (billing.enabled && /^cs_[\w]+$/.test(req.query.session_id || '')) {
      try { await billing.completeCheckout(req.query.session_id); }
      catch (e) { console.error('[billing] return:', e.message); }
    }
    res.redirect(303, '/#/profile?upgraded=1');
  });

  app.use(express.json({ limit: '1mb' }));
  app.use('/api', auth.csrfGuard);
  app.use('/api', auth.loadRequest);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (req, file, cb) => cb(null, ALLOWED_UPLOADS.includes(file.mimetype)),
  });

  // ---------- helpers ----------
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const today = () => new Date().toISOString().slice(0, 10);
  const num = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
  const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  const planOf = u => PLANS[u.plan] || PLANS.free;
  const ownVehicle = (req, id) => db.get('vehicles', v => v.id === id && v.userId === req.user.id);
  const vehicleLabel = v => v.nickname || [v.year, v.make, v.model].filter(Boolean).join(' ') || 'Vehicle';

  function currentMiles(vehicleId) {
    const rows = db.all('mileage', m => m.vehicleId === vehicleId);
    if (!rows.length) return { miles: null, date: null };
    // Odometers only go up, so the highest reading is the current one.
    const last = rows.reduce((a, b) => (b.miles > a.miles || (b.miles === a.miles && b.date > a.date) ? b : a));
    return { miles: last.miles, date: last.date };
  }

  const paceOf = vehicleId => milesPerDayOf(db.all('mileage', m => m.vehicleId === vehicleId));
  const withProjection = (r, miles, pace) => ({ ...r, projected: projectDue(r, miles, pace) });
  const fuelOf = vehicleId => db.all('fuel', f => f.vehicleId === vehicleId).sort((a, b) => b.date.localeCompare(a.date) || b.miles - a.miles);

  // Due and coming-up reminders across the user's vehicles, soonest first.
  function openReminders(vehicles) {
    const order = { due: 0, soon: 1, later: 2 };
    const out = [];
    for (const v of vehicles) {
      const pace = paceOf(v.id);
      for (const r of db.all('reminders', r => r.vehicleId === v.id && r.status === 'open')) {
        out.push({ ...withProjection(r, v.currentMiles, pace), state: reminderState(r, v.currentMiles), vehicleLabel: v.label });
      }
    }
    return out.sort((a, b) => order[a.state] - order[b.state] || (a.projected.date || '9').localeCompare(b.projected.date || '9'));
  }

  function vehicleSummary(v) {
    const cm = currentMiles(v.id);
    const reminders = db.all('reminders', r => r.vehicleId === v.id && r.status === 'open')
      .map(r => ({ ...r, state: reminderState(r, cm.miles) }));
    const due = reminders.filter(r => r.state === 'due').length;
    const soon = reminders.filter(r => r.state === 'soon').length;
    const status = due ? `${due} item${due > 1 ? 's' : ''} due` : soon ? `${soon} coming up soon` : 'All caught up';
    return { ...v, label: vehicleLabel(v), currentMiles: cm.miles, milesDate: cm.date, attention: { due, soon, status } };
  }

  function costs(expenses, vehicleIds) {
    const month = today().slice(0, 7);
    const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
    const sum = rows => Math.round(rows.reduce((s, e) => s + e.amount, 0) * 100) / 100;
    const last12 = expenses.filter(e => e.date >= yearAgo);
    const byCategory = {};
    for (const e of last12) byCategory[e.category] = Math.round(((byCategory[e.category] || 0) + e.amount) * 100) / 100;
    let costPerMile = null;
    if (vehicleIds.length === 1) {
      const miles = db.all('mileage', m => m.vehicleId === vehicleIds[0] && m.date >= yearAgo).map(m => m.miles);
      const span = miles.length > 1 ? Math.max(...miles) - Math.min(...miles) : 0;
      if (span >= 500 && last12.length) costPerMile = Math.round((sum(last12) / span) * 100) / 100;
    }
    const firstDate = last12.map(e => e.date).sort()[0];
    const months = firstDate ? Math.max(1, Math.ceil((Date.now() - new Date(firstDate)) / (30.44 * 864e5))) : 1;
    return {
      thisMonth: sum(expenses.filter(e => e.date.startsWith(month))),
      last12Months: sum(last12),
      // Only average once there are ~3 months of records, so one bill doesn't read as a monthly cost.
      monthlyAverage: last12.length && months >= 3 ? Math.round((sum(last12) / months) * 100) / 100 : null,
      byCategory, costPerMile,
      note: 'Based only on spending you have recorded.',
    };
  }

  function useAi(req, res) {
    const month = today().slice(0, 7);
    const u = req.user;
    if (!aiBurst(u.id)) { bad(res, 'That’s a lot of AI requests in a minute. Please wait a moment and try again.', 429); return false; }
    const used = u.aiUsage?.month === month ? u.aiUsage.count : 0;
    if (used >= planOf(u).aiPerMonth) {
      bad(res, `You’ve used this month’s ${planOf(u).aiPerMonth} AI requests on the ${planOf(u).name} plan.`, 402);
      return false;
    }
    db.update('users', u.id, { aiUsage: { month, count: used + 1 } });
    return true;
  }

  const publicUser = u => ({
    id: u.id, name: u.name, email: u.email, plan: u.plan, planInfo: planOf(u),
    aiUsedThisMonth: u.aiUsage?.month === today().slice(0, 7) ? u.aiUsage.count : 0,
    subscription: u.stripeSubscriptionId ? { status: u.subscriptionStatus, renewsAt: u.renewsAt || null, cancelAtPeriodEnd: !!u.cancelAtPeriodEnd } : null,
  });
  const origin = req => `${req.protocol}://${req.get('host')}`;
  const limited = (req, res, what) => {
    if (loginLimit(`${what}:${req.ip}`)) return false;
    bad(res, 'Too many attempts. Please wait a few minutes and try again.', 429);
    return true;
  };

  // ---------- auth ----------
  app.post('/api/auth/signup', async (req, res) => {
    if (limited(req, res, 'signup')) return;
    const email = str(req.body.email, 120).toLowerCase();
    const name = str(req.body.name, 60);
    const password = String(req.body.password || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 'Please enter a valid email.');
    if (password.length < 8) return bad(res, 'Use at least 8 characters for your password.');
    if (await store.findByLookup('users', email)) return bad(res, 'An account with this email already exists.');
    const { salt, hash } = hashPassword(password);
    const user = db.insert('users', { email, name: name || email.split('@')[0], salt, hash, plan: 'free' });
    auth.startSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
  });

  app.post('/api/auth/login', async (req, res) => {
    if (limited(req, res, 'login')) return;
    const email = str(req.body.email, 120).toLowerCase();
    const user = await store.findByLookup('users', email);
    if (!user || !verifyPassword(String(req.body.password || ''), user.salt, user.hash)) return bad(res, 'Email or password is incorrect.', 401);
    auth.startSession(res, user.id);
    res.json({ user: publicUser(user) });
  });

  app.post('/api/auth/logout', (req, res) => { auth.endSession(req, res); res.json({ ok: true }); });

  // Password reset: a one-hour, single-use link by email. The reply is the same
  // whether or not the email has an account, so it can't be used to probe.
  app.post('/api/auth/forgot', async (req, res) => {
    if (limited(req, res, 'forgot')) return;
    const email = str(req.body.email, 120).toLowerCase();
    const user = email && await store.findByLookup('users', email);
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      db.insert('resets', { userId: user.id, tokenHash: tokenHash(token), expires: new Date(Date.now() + 3600e3).toISOString() });
      const link = `${publicUrl || origin(req)}/#/reset/${token}`;
      try {
        await mailer.send({ to: user.email, subject: 'Reset your Vehicle OS password',
          text: `Hi ${user.name},\n\nUse this link within an hour to choose a new password:\n${link}\n\nIf you didn't ask for this, you can ignore this email.\n\nVehicle OS` });
      } catch (e) { console.error('[mail]', e.message); }
    }
    res.json({ ok: true, message: 'If that email has an account, a reset link is on its way.' });
  });

  app.post('/api/auth/reset', async (req, res) => {
    if (limited(req, res, 'reset')) return;
    const password = String(req.body.password || '');
    if (password.length < 8) return bad(res, 'Use at least 8 characters for your password.');
    const r = await store.findByLookup('resets', tokenHash(str(req.body.token, 100)));
    if (!r || new Date(r.expires) < new Date()) return bad(res, 'This reset link has expired. Please ask for a new one.');
    // Work inside the account's own records from here on.
    const view = createView(store, await store.loadUser(r.userId));
    const user = view.get('users', u => u.id === r.userId);
    if (!user) return bad(res, 'This reset link has expired. Please ask for a new one.');
    await runWithView(view, async () => {
      view.update('users', user.id, hashPassword(password));
      view.remove('resets', () => true);
      view.remove('sessions', () => true); // sign out everywhere else
      auth.startSession(res, user.id);
      await view.commit();
    });
    res.json({ user: publicUser(user) });
  });

  app.get('/api/config', (req, res) => res.json({
    ai: { name: ai.name, label: ai.label }, plans: PLANS, categories: CATEGORY_LABELS,
    expenseCategories: EXPENSE_CATEGORIES, guidelineNote: GUIDELINE_NOTE,
    billing: { enabled: !!billing.enabled, testMode: !!billing.testMode, previewSwitching: !billing.enabled && !production },
    passwordReset: !!mailer.enabled || !production,
  }));

  // Everything below requires a signed-in user.
  app.use('/api', auth.requireUser);

  app.get('/api/me', (req, res) => res.json({ user: publicUser(req.user) }));

  // ---------- vehicles ----------
  app.get('/api/vin/:vin', async (req, res) => {
    try { res.json(await vinDecoder(req.params.vin)); } catch (e) { bad(res, e.message); }
  });

  app.get('/api/vehicles', (req, res) => {
    res.json(db.all('vehicles', v => v.userId === req.user.id).map(vehicleSummary));
  });

  function vehicleFields(body) {
    const out = {
      nickname: str(body.nickname, 40), year: num(body.year), make: str(body.make, 40), model: str(body.model, 60),
      trim: str(body.trim, 60), engine: str(body.engine, 80), vin: str(body.vin, 17).toUpperCase(), color: str(body.color, 30),
      ownership: ['owned', 'financed', 'leased', 'other'].includes(body.ownership) ? body.ownership : 'owned',
      purchaseDate: isDate(body.purchaseDate) ? body.purchaseDate : null, purchasePrice: num(body.purchasePrice),
      primaryDriver: str(body.primaryDriver, 40),
    };
    return out;
  }

  app.post('/api/vehicles', (req, res) => {
    const count = db.all('vehicles', v => v.userId === req.user.id).length;
    const plan = planOf(req.user);
    if (count >= plan.vehicles) return bad(res, `The ${plan.name} plan includes ${plan.vehicles} vehicle${plan.vehicles > 1 ? 's' : ''}. Upgrade in Profile to add more.`, 402);
    const f = vehicleFields(req.body);
    if (!f.make && !f.model && !f.nickname) return bad(res, 'Add a make and model, or a nickname.');
    const v = db.insert('vehicles', { userId: req.user.id, ...f });
    const miles = num(req.body.currentMiles);
    if (miles != null) db.insert('mileage', { vehicleId: v.id, userId: req.user.id, miles, date: today(), source: 'manual' });
    if (req.body.seedReminders !== false) seedReminders(db, v, miles);
    res.status(201).json(vehicleSummary(v));
  });

  app.get('/api/vehicles/:id', (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const s = vehicleSummary(v);
    const expenses = db.all('expenses', e => e.vehicleId === v.id);
    const pace = paceOf(v.id);
    const fuel = fuelOf(v.id);
    res.json({
      vehicle: s,
      mileage: db.all('mileage', m => m.vehicleId === v.id).sort((a, b) => b.date.localeCompare(a.date)),
      reminders: db.all('reminders', r => r.vehicleId === v.id && r.status !== 'na')
        .map(r => ({ ...withProjection(r, s.currentMiles, pace), state: r.status === 'open' ? reminderState(r, s.currentMiles) : r.status }))
        .sort((a, b) => ({ due: 0, soon: 1, later: 2 }[a.state] ?? 3) - ({ due: 0, soon: 1, later: 2 }[b.state] ?? 3)),
      services: db.all('services', x => x.vehicleId === v.id).sort((a, b) => b.date.localeCompare(a.date)),
      expenses: expenses.sort((a, b) => b.date.localeCompare(a.date)),
      documents: db.all('documents', d => d.vehicleId === v.id && d.status !== 'discarded').map(publicDoc),
      costs: costs(expenses, [v.id]),
      fuel, fuelStats: fuelStats(fuel), trend: spendTrend(expenses),
    });
  });

  app.patch('/api/vehicles/:id', (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const f = vehicleFields({ ...v, ...req.body });
    res.json(vehicleSummary(db.update('vehicles', v.id, f)));
  });

  app.delete('/api/vehicles/:id', async (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    await removeFiles(db.all('documents', d => d.vehicleId === v.id));
    for (const c of ['mileage', 'services', 'expenses', 'reminders', 'documents', 'fuel']) db.remove(c, r => r.vehicleId === v.id);
    db.remove('vehicles', r => r.id === v.id);
    res.json({ ok: true });
  });

  app.post('/api/vehicles/:id/mileage', (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const miles = num(req.body.miles);
    const date = isDate(req.body.date) ? req.body.date : today();
    if (miles == null || miles < 0 || miles > 2_000_000) return bad(res, 'Enter the odometer reading in miles.');
    const prior = db.all('mileage', m => m.vehicleId === v.id && m.date <= date).sort((a, b) => b.miles - a.miles)[0];
    if (prior && miles < prior.miles) return bad(res, `That’s lower than ${prior.miles.toLocaleString()} mi recorded on ${prior.date}.`);
    const later = db.all('mileage', m => m.vehicleId === v.id && m.date > date).sort((a, b) => a.miles - b.miles)[0];
    if (later && miles > later.miles) return bad(res, `That’s higher than ${later.miles.toLocaleString()} mi recorded later, on ${later.date}.`);
    const row = db.insert('mileage', { vehicleId: v.id, userId: req.user.id, miles, date, source: 'manual' });
    res.status(201).json(row);
  });

  // ---------- fuel ----------
  app.post('/api/vehicles/:id/fuel', (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const date = isDate(req.body.date) ? req.body.date : today();
    const miles = num(req.body.miles);
    const gallons = num(req.body.gallons);
    let total = num(req.body.total);
    const price = num(req.body.pricePerGallon);
    if (miles == null || miles < 0 || miles > 2_000_000) return bad(res, 'Enter the odometer reading.');
    if (gallons == null || gallons <= 0 || gallons > 300) return bad(res, 'Enter how many gallons you added.');
    if (total == null && price != null) total = Math.round(price * gallons * 100) / 100;
    if (total == null || total <= 0) return bad(res, 'Enter the total cost or the price per gallon.');
    const prior = db.all('mileage', m => m.vehicleId === v.id && m.date <= date).sort((a, b) => b.miles - a.miles)[0];
    if (prior && miles < prior.miles) return bad(res, `That’s lower than ${prior.miles.toLocaleString()} mi recorded on ${prior.date}.`);
    const station = str(req.body.station, 80);
    const fullTank = req.body.fullTank !== false && req.body.fullTank !== 'false' && req.body.fullTank !== 'off';
    const fill = db.insert('fuel', { vehicleId: v.id, userId: req.user.id, date, miles, gallons, total, pricePerGallon: Math.round((total / gallons) * 1000) / 1000, fullTank, station });
    const expense = db.insert('expenses', { vehicleId: v.id, userId: req.user.id, date, category: 'fuel', amount: total, note: `${gallons} gal${station ? ' · ' + station : ''}`, fuelId: fill.id, serviceId: null, documentId: null });
    db.update('fuel', fill.id, { expenseId: expense.id });
    const cm = currentMiles(v.id);
    if (cm.miles == null || miles > cm.miles) db.insert('mileage', { vehicleId: v.id, userId: req.user.id, miles, date, source: 'fuel' });
    res.status(201).json({ fill, stats: fuelStats(fuelOf(v.id)) });
  });

  app.delete('/api/fuel/:id', (req, res) => {
    const f = db.get('fuel', f => f.id === req.params.id && f.userId === req.user.id);
    if (!f) return bad(res, 'Fill-up not found.', 404);
    db.remove('expenses', e => e.fuelId === f.id);
    db.remove('fuel', x => x.id === f.id);
    res.json({ ok: true });
  });

  // Calendar file of upcoming reminders, so the phone's own calendar can alert.
  app.get('/api/calendar', (req, res) => {
    const vehicles = db.all('vehicles', v => v.userId === req.user.id && (!req.query.vehicleId || v.id === req.query.vehicleId)).map(vehicleSummary);
    res.json(calendarFile(openReminders(vehicles)));
  });

  function calendarFile(reminders) {
    const items = reminders.filter(r => r.projected.date).map(r => ({
      id: r.id, title: r.title, vehicleLabel: r.vehicleLabel, date: r.projected.date < today() ? today() : r.projected.date,
      note: [r.dueMiles != null && `Due around ${r.dueMiles.toLocaleString()} mi.`, r.projected.estimated && 'Date estimated from how much you drive.', r.basis === 'guideline' && GUIDELINE_NOTE].filter(Boolean).join(' '),
    }));
    return { filename: 'car-maintenance.ics', count: items.length, ics: remindersIcs(items) };
  }

  // ---------- reminders ----------
  app.post('/api/vehicles/:id/reminders', (req, res) => {
    const v = ownVehicle(req, req.params.id);
    if (!v) return bad(res, 'Vehicle not found.', 404);
    const title = str(req.body.title, 80);
    if (!title) return bad(res, 'Give the reminder a name.');
    const dueDate = isDate(req.body.dueDate) ? req.body.dueDate : null;
    const dueMiles = num(req.body.dueMiles);
    if (!dueDate && dueMiles == null) return bad(res, 'Set a date, a mileage, or both.');
    const r = db.insert('reminders', {
      vehicleId: v.id, userId: req.user.id, title, category: CATEGORIES.includes(req.body.category) ? req.body.category : 'other',
      dueDate, dueMiles, intervalMiles: num(req.body.intervalMiles), intervalMonths: num(req.body.intervalMonths),
      basis: 'user', status: 'open',
    });
    res.status(201).json(r);
  });

  app.patch('/api/reminders/:id', (req, res) => {
    const r = db.get('reminders', r => r.id === req.params.id && r.userId === req.user.id);
    if (!r) return bad(res, 'Reminder not found.', 404);
    const patch = {};
    if (req.body.action === 'done') {
      const cm = currentMiles(r.vehicleId);
      Object.assign(patch, nextDue(r, today(), cm.miles));
    } else if (req.body.action === 'snooze') {
      const days = Math.min(Math.max(num(req.body.days) || 30, 1), 365);
      patch.dueDate = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
      if (r.dueMiles != null) patch.dueMiles = r.dueMiles + 500;
    } else if (req.body.action === 'na') {
      patch.status = 'na';
    } else {
      if (req.body.dueDate !== undefined) patch.dueDate = isDate(req.body.dueDate) ? req.body.dueDate : null;
      if (req.body.dueMiles !== undefined) patch.dueMiles = num(req.body.dueMiles);
      if (req.body.title) patch.title = str(req.body.title, 80);
    }
    res.json(db.update('reminders', r.id, patch));
  });

  app.delete('/api/reminders/:id', (req, res) => {
    db.remove('reminders', r => r.id === req.params.id && r.userId === req.user.id);
    res.json({ ok: true });
  });

  // ---------- service history & expenses ----------
  app.post('/api/services', (req, res) => {
    const v = ownVehicle(req, req.body.vehicleId);
    if (!v) return bad(res, 'Choose a vehicle.');
    const date = isDate(req.body.date) ? req.body.date : today();
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'other';
    const title = str(req.body.title, 120) || CATEGORY_LABELS[category];
    const cost = num(req.body.cost);
    const mileage = num(req.body.mileage);
    const created = recordService(req.user.id, v, {
      date, mileage, shop: str(req.body.shop, 80), title, notes: str(req.body.notes, 1000),
      lineItems: [{ description: title, category, amount: cost }], cost, source: 'manual', documentId: null,
    });
    res.status(201).json(created);
  });

  function recordService(userId, v, s) {
    const categories = [...new Set((s.lineItems || []).map(i => i.category).filter(Boolean))];
    const service = db.insert('services', {
      vehicleId: v.id, userId, date: s.date, mileage: s.mileage, shop: s.shop, title: s.title,
      categories: categories.length ? categories : ['other'], lineItems: s.lineItems, cost: s.cost, notes: s.notes,
      source: s.source, documentId: s.documentId,
    });
    let expense = null;
    if (s.cost != null && s.cost > 0) {
      const isMaint = categories.length && categories.every(c => !['repair', 'diagnostic'].includes(c));
      expense = db.insert('expenses', {
        vehicleId: v.id, userId, date: s.date, category: isMaint ? 'maintenance' : 'repair', amount: s.cost,
        note: s.title + (s.shop ? ` · ${s.shop}` : ''), serviceId: service.id, documentId: s.documentId,
      });
    }
    let mileageEntry = null;
    const cm = currentMiles(v.id);
    if (s.mileage != null && (cm.miles == null || s.mileage > cm.miles)) {
      mileageEntry = db.insert('mileage', { vehicleId: v.id, userId, miles: s.mileage, date: s.date, source: s.source === 'invoice' ? 'invoice' : 'service' });
    }
    const reminders = advanceReminders(db, v.id, categories, s.date, s.mileage);
    return { service, expense, mileage: mileageEntry, remindersUpdated: reminders.map(r => ({ id: r.id, title: r.title, dueDate: r.dueDate, dueMiles: r.dueMiles })) };
  }

  app.delete('/api/services/:id', (req, res) => {
    const s = db.get('services', s => s.id === req.params.id && s.userId === req.user.id);
    if (!s) return bad(res, 'Record not found.', 404);
    db.remove('expenses', e => e.serviceId === s.id);
    db.remove('services', x => x.id === s.id);
    res.json({ ok: true });
  });

  app.post('/api/expenses', (req, res) => {
    const v = ownVehicle(req, req.body.vehicleId);
    if (!v) return bad(res, 'Choose a vehicle.');
    const amount = num(req.body.amount);
    if (amount == null || amount <= 0) return bad(res, 'Enter an amount.');
    const e = db.insert('expenses', {
      vehicleId: v.id, userId: req.user.id, date: isDate(req.body.date) ? req.body.date : today(),
      category: EXPENSE_CATEGORIES.includes(req.body.category) ? req.body.category : 'other',
      amount, note: str(req.body.note, 200), recurring: req.body.recurring === true, serviceId: null, documentId: null,
    });
    res.status(201).json(e);
  });

  app.delete('/api/expenses/:id', (req, res) => {
    db.remove('fuel', f => f.expenseId === req.params.id && f.userId === req.user.id);
    db.remove('expenses', e => e.id === req.params.id && e.userId === req.user.id);
    res.json({ ok: true });
  });

  app.get('/api/activity', (req, res) => {
    const vid = req.query.vehicleId;
    const vehicles = db.all('vehicles', v => v.userId === req.user.id);
    const ids = new Set(vehicles.filter(v => !vid || v.id === vid).map(v => v.id));
    const label = Object.fromEntries(vehicles.map(v => [v.id, vehicleLabel(v)]));
    const items = [
      ...db.all('services', s => ids.has(s.vehicleId)).map(s => ({ kind: 'service', ...s, vehicleLabel: label[s.vehicleId] })),
      ...db.all('expenses', e => ids.has(e.vehicleId) && !e.serviceId).map(e => ({ kind: 'expense', ...e, vehicleLabel: label[e.vehicleId] })),
      ...db.all('mileage', m => ids.has(m.vehicleId) && m.source === 'manual').map(m => ({ kind: 'mileage', ...m, vehicleLabel: label[m.vehicleId] })),
    ].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    const expenses = db.all('expenses', e => ids.has(e.vehicleId));
    res.json({ items, costs: costs(expenses, [...ids]), trend: spendTrend(expenses) });
  });

  // ---------- documents & invoice capture ----------
  const publicDoc = d => ({
    id: d.id, vehicleId: d.vehicleId, kind: d.kind, filename: d.filename, mime: d.mime, size: d.size,
    status: d.status, extraction: d.extraction, uploadedAt: d.createdAt, serviceId: d.serviceId || null,
  });
  const removeFiles = docs => store.removeFiles(docs.map(d => d.storedName).filter(Boolean));

  app.post('/api/documents', upload.single('file'), async (req, res) => {
    if (!req.file) return bad(res, 'Please choose a PDF, photo (JPG/PNG) or text file up to 15 MB.');
    const v = ownVehicle(req, req.body.vehicleId);
    if (!v) return bad(res, 'Choose a vehicle.');
    const kind = ['invoice', 'insurance', 'registration', 'inspection', 'warranty', 'purchase', 'other'].includes(req.body.kind) ? req.body.kind : 'invoice';
    // Files are keyed by owner, so one account's file can't be named from another.
    const storedName = `${req.user.id}/${db.id()}`;
    await store.putFile(storedName, req.file.buffer, req.file.mimetype);
    const doc = db.insert('documents', {
      vehicleId: v.id, userId: req.user.id, kind, filename: str(req.file.originalname, 120), mime: req.file.mimetype,
      size: req.file.size, storedName, status: kind === 'invoice' ? 'processing' : 'stored', extraction: null,
    });
    if (kind !== 'invoice') return res.status(201).json(publicDoc(doc));
    if (!useAi(req, res)) { db.update('documents', doc.id, { status: 'stored' }); return; }
    try {
      const extraction = await ai.extractDocument({ buffer: req.file.buffer, mime: req.file.mimetype, filename: req.file.originalname, vehicle: v });
      res.status(201).json(publicDoc(db.update('documents', doc.id, { status: 'pending_review', extraction })));
    } catch (e) {
      db.update('documents', doc.id, { status: 'stored' });
      bad(res, `We saved your file but couldn’t read it: ${e.message}`, 422);
    }
  });

  app.get('/api/documents', (req, res) => {
    res.json(db.all('documents', d => d.userId === req.user.id && d.status !== 'discarded').map(publicDoc));
  });

  app.get('/api/documents/:id/file', async (req, res) => {
    const d = db.get('documents', d => d.id === req.params.id && d.userId === req.user.id);
    if (!d) return bad(res, 'Document not found.', 404);
    const bytes = await store.getFile(d.storedName);
    if (!bytes) return bad(res, 'That file is no longer available.', 404);
    res.set('Content-Type', d.mime);
    res.set('Content-Disposition', `inline; filename="${d.filename.replace(/[^\w.\- ]/g, '_')}"`);
    res.set('Cache-Control', 'private, no-store');
    res.end(bytes);
  });

  // The user reviews and edits the extraction; only now do records change.
  app.post('/api/documents/:id/confirm', (req, res) => {
    const d = db.get('documents', d => d.id === req.params.id && d.userId === req.user.id);
    if (!d) return bad(res, 'Document not found.', 404);
    if (d.status === 'confirmed') return bad(res, 'This invoice is already in your history.', 409);
    const v = ownVehicle(req, req.body.vehicleId || d.vehicleId);
    if (!v) return bad(res, 'Choose a vehicle.');
    if (!isDate(req.body.date)) return bad(res, 'Please confirm the service date.');
    const lineItems = (Array.isArray(req.body.lineItems) ? req.body.lineItems : []).slice(0, 50)
      .map(i => ({ description: str(i.description, 160), category: CATEGORIES.includes(i.category) ? i.category : 'other', amount: num(i.amount) }))
      .filter(i => i.description);
    const total = num(req.body.total);
    const cats = [...new Set(lineItems.map(i => i.category))];
    const title = str(req.body.title, 120) || (cats.length ? cats.slice(0, 3).map(c => CATEGORY_LABELS[c]).join(', ') : 'Service');
    const created = recordService(req.user.id, v, {
      date: req.body.date, mileage: num(req.body.mileage), shop: str(req.body.shop, 80), title,
      notes: str(req.body.notes, 1000), lineItems, cost: total, source: 'invoice', documentId: d.id,
    });
    db.update('documents', d.id, { status: 'confirmed', vehicleId: v.id, serviceId: created.service.id });
    res.json(created);
  });

  app.delete('/api/documents/:id', async (req, res) => {
    const d = db.get('documents', d => d.id === req.params.id && d.userId === req.user.id);
    if (!d) return bad(res, 'Document not found.', 404);
    await removeFiles([d]);
    db.remove('documents', x => x.id === d.id);
    for (const s of db.all('services', s => s.documentId === d.id)) db.update('services', s.id, { documentId: null });
    res.json({ ok: true });
  });

  // ---------- home ----------
  app.get('/api/home', (req, res) => {
    const vehicles = db.all('vehicles', v => v.userId === req.user.id).map(vehicleSummary);
    const ids = new Set(vehicles.map(v => v.id));
    const reminders = openReminders(vehicles);
    const expenses = db.all('expenses', e => ids.has(e.vehicleId));
    const c = costs(expenses, [...ids]);
    const pending = db.all('documents', d => d.userId === req.user.id && d.status === 'pending_review').map(publicDoc);
    res.json({
      user: publicUser(req.user), vehicles, nextUp: reminders.slice(0, 2), costs: c,
      alerts: reminders.filter(r => r.state === 'due' || (r.state === 'soon' && r.projected.date && r.projected.date <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10))),
      pendingReviews: pending, insight: insight(vehicles, reminders, expenses, c),
    });
  });

  function insight(vehicles, reminders, expenses, c) {
    if (!vehicles.length) return null;
    const services = db.all('services', s => vehicles.some(v => v.id === s.vehicleId));
    if (!services.length) return 'Upload your most recent repair invoice. I’ll read it and start your service history for you.';
    const due = reminders.filter(r => r.state === 'due');
    if (due.length) return `${due[0].title} looks due on ${due[0].vehicleLabel}. If it’s already been done, upload the receipt and I’ll update the schedule.`;
    if (vehicles.some(v => v.currentMiles == null)) return 'Adding the current mileage helps me time your next service more accurately.';
    if (c.last12Months > 0) return `You’ve recorded $${c.last12Months.toLocaleString('en-US', { maximumFractionDigits: 0 })} in vehicle spending over the past year${c.monthlyAverage ? `, about $${Math.round(c.monthlyAverage)} a month` : ''}. Logging fuel and insurance too gives you the full picture.`;
    return 'Everything looks up to date. Nice work.';
  }

  // ---------- assistant ----------
  function assistantContext(userId) {
    const vehicles = db.all('vehicles', v => v.userId === userId).map(vehicleSummary);
    const ids = new Set(vehicles.map(v => v.id));
    const milesOf = id => vehicles.find(v => v.id === id)?.currentMiles;
    return {
      vehicles: vehicles.map(v => {
        const f = fuelStats(fuelOf(v.id));
        return { id: v.id, label: v.label, year: v.year, make: v.make, model: v.model, trim: v.trim, engine: v.engine, currentMiles: v.currentMiles, milesDate: v.milesDate, ownership: v.ownership, purchaseDate: v.purchaseDate, purchasePrice: v.purchasePrice,
          fuelEconomy: f.count ? { fillUps: f.count, averageMpg: f.avgMpg, latestMpg: f.lastMpg, fuelCostPerMile: f.fuelCostPerMile, averagePricePerGallon: f.avgPricePerGallon } : null };
      }),
      services: db.all('services', s => ids.has(s.vehicleId)).map(s => ({ id: s.id, vehicleId: s.vehicleId, date: s.date, mileage: s.mileage, shop: s.shop, title: s.title, categories: s.categories, lineItems: s.lineItems, cost: s.cost, notes: s.notes, source: s.source })),
      expenses: db.all('expenses', e => ids.has(e.vehicleId)).map(e => ({ id: e.id, vehicleId: e.vehicleId, date: e.date, category: e.category, amount: e.amount, note: e.note })),
      reminders: db.all('reminders', r => ids.has(r.vehicleId) && r.status === 'open').map(r => ({ id: r.id, vehicleId: r.vehicleId, title: r.title, category: r.category, dueDate: r.dueDate, dueMiles: r.dueMiles, basis: r.basis, status: r.status, state: reminderState(r, milesOf(r.vehicleId)), lastDoneDate: r.lastDoneDate, lastDoneMiles: r.lastDoneMiles })),
      documents: db.all('documents', d => ids.has(d.vehicleId) && d.status !== 'discarded').map(d => ({ id: d.id, vehicleId: d.vehicleId, kind: d.kind, filename: d.filename, uploadedAt: d.createdAt, summary: d.extraction?.summary })),
    };
  }

  function describeSource(ctx, id) {
    const s = ctx.services.find(x => x.id === id);
    if (s) return { id, type: 'service', label: `${s.title} · ${s.date}` };
    const e = ctx.expenses.find(x => x.id === id);
    if (e) return { id, type: 'expense', label: `${e.category} $${e.amount} · ${e.date}` };
    const r = ctx.reminders.find(x => x.id === id);
    if (r) return { id, type: 'reminder', label: `${r.title}${r.basis === 'guideline' ? ' (general guideline)' : ''}` };
    const d = ctx.documents.find(x => x.id === id);
    if (d) return { id, type: 'document', label: d.filename };
    return null;
  }

  app.post('/api/assistant', async (req, res) => {
    const question = str(req.body.question, 1000);
    if (!question) return bad(res, 'Ask a question about your vehicle.');
    const vehicleId = req.body.vehicleId && ownVehicle(req, req.body.vehicleId) ? req.body.vehicleId : null;
    if (ai.name !== 'offline' && !useAi(req, res)) return;
    const context = assistantContext(req.user.id);
    const history = (Array.isArray(req.body.history) ? req.body.history : []).slice(-6)
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', text: str(m.text, 2000) }));
    const out = await ai.answer({ question, history, context, vehicleId });
    const sources = [...new Set(out.sourceIds || [])].map(id => describeSource(context, id)).filter(Boolean);
    res.json({ answer: out.answer, sources, mode: out.aiError ? 'offline' : ai.name });
  });

  // ---------- account: plan, export, deletion ----------
  // With Stripe: new subscribers go to Checkout; existing ones change plan,
  // card or cancel in the Customer Portal. Without Stripe (local development
  // only) plan changes apply instantly so the app can be tried out.
  app.post('/api/account/plan', async (req, res) => {
    const plan = req.body.plan;
    if (!PLANS[plan]) return bad(res, 'Unknown plan.');
    const count = db.all('vehicles', v => v.userId === req.user.id).length;
    if (count > PLANS[plan].vehicles) return bad(res, `Remove vehicles to ${PLANS[plan].vehicles} first.`);
    if (billing.enabled) {
      const subscribed = ['active', 'trialing', 'past_due'].includes(req.user.subscriptionStatus);
      if (subscribed) return res.json({ redirect: await billing.portal(req.user, origin(req)) });
      if (plan === 'free') return res.json({ user: publicUser(req.user) });
      return res.json({ redirect: await billing.checkout(db, req.user, plan, origin(req)) });
    }
    if (production) return bad(res, 'Paid plans aren’t available yet. Check back soon.', 503);
    res.json({ user: publicUser(db.update('users', req.user.id, { plan })) });
  });

  app.post('/api/billing/portal', async (req, res) => {
    if (!billing.enabled) return bad(res, 'Billing isn’t set up yet.', 503);
    res.json({ redirect: await billing.portal(req.user, origin(req)) });
  });

  app.get('/api/account/export', (req, res) => {
    const uid = req.user.id;
    const mine = c => db.all(c, r => r.userId === uid).map(({ userId, ...rest }) => rest);
    const data = {
      exportedAt: new Date().toISOString(), format: 'vehicle-os-export-v1',
      account: { name: req.user.name, email: req.user.email, plan: req.user.plan, createdAt: req.user.createdAt },
      vehicles: mine('vehicles'), mileage: mine('mileage'), services: mine('services'), expenses: mine('expenses'),
      reminders: mine('reminders'), fuel: mine('fuel'), documents: mine('documents').map(({ storedName, ...d }) => d),
    };
    res.set('Content-Disposition', `attachment; filename="vehicle-os-export-${today()}.json"`);
    res.json(data);
  });

  app.delete('/api/account', async (req, res) => {
    if (!verifyPassword(String(req.body.password || ''), req.user.salt, req.user.hash)) return bad(res, 'Password is incorrect.', 401);
    if (billing.enabled) {
      try { await billing.deleteCustomer(req.user); }
      catch (e) { console.error('[billing] delete customer:', e.message); return bad(res, 'We couldn’t cancel your subscription just now, so nothing was deleted. Please try again.', 502); }
    }
    await removeFiles(db.all('documents', () => true));
    await store.deleteUser(req.user.id);
    auth.endSession(req, res);
    req.db.discard();
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => bad(res, 'Not found.', 404));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (err instanceof multer.MulterError) return bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 15 MB.' : err.message);
    bad(res, 'Something went wrong. Please try again.', 500);
  });

  // ---------- legal pages ----------
  const contact = process.env.SUPPORT_EMAIL
    ? `<a href="mailto:${process.env.SUPPORT_EMAIL}">${process.env.SUPPORT_EMAIL}</a>`
    : 'reply to any email from us, or use the contact details on this site.';
  for (const page of ['privacy', 'terms']) {
    const html = fs.readFileSync(path.join(here, '..', 'public', 'legal', `${page}.html`), 'utf8')
      .replaceAll('{{CONTACT}}', contact).replaceAll('{{UPDATED}}', 'December 13, 2026');
    app.get(`/${page}`, (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(html));
  }

  // ---------- web app ----------
  // HTML and the service worker are always revalidated so a deploy reaches
  // everyone on their next visit; other files can be cached briefly.
  const noCache = /\.(html|webmanifest)$|\/sw\.js$/;
  app.use(express.static(path.join(here, '..', 'public'), {
    extensions: ['html'],
    setHeaders: (res, file) => res.set('Cache-Control', noCache.test(file) ? 'no-cache' : 'public, max-age=300'),
  }));
  app.get('/{*splat}', (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(here, '..', 'public', 'index.html')); });

  app.locals.store = store;
  app.locals.billing = billing;
  return app;
}
