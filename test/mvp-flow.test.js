// End-to-end test of the MVP success flow from the product spec, run against
// the real HTTP API with the offline AI provider and a temporary data folder.
// Set TEST_DATABASE_URL to run the same flow against Postgres.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { stubProvider } from '../server/ai/stub.js';

let server, base, dataDir, appRef;
const jar = {};
const fakeVin = async vin => ({ vin, year: 2019, make: 'Toyota', model: 'Camry', trim: 'LE', engine: '2.5L 4-cyl Gasoline' });

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vos-'));
  const app = await createApp({ dataDir, databaseUrl: process.env.TEST_DATABASE_URL || '', ai: stubProvider, vinDecoder: fakeVin, production: false, billing: { enabled: false, init: async () => {} } });
  appRef = app;
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await appRef.locals.store.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(who, method, p, body, form) {
  const headers = { 'X-Requested-With': 'vehicle-os' };
  if (jar[who]) headers.Cookie = jar[who];
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const set = res.headers.get('set-cookie');
  if (set) jar[who] = set.split(';')[0];
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}

test('MVP success flow: account → vehicle → mileage → invoice → confirm → history → assistant', async () => {
  // 1. Create an account
  let r = await call('a', 'POST', '/auth/signup', { name: 'Sam', email: 'sam@example.com', password: 'correct horse' });
  assert.equal(r.status, 201);

  // 2. Add a vehicle (VIN lookup fills the details)
  r = await call('a', 'GET', '/vin/4T1B11HK5KU000000');
  assert.equal(r.data.make, 'Toyota');
  r = await call('a', 'POST', '/vehicles', { ...r.data });
  assert.equal(r.status, 201);
  const vid = r.data.id;

  // 3. Record mileage
  r = await call('a', 'POST', `/vehicles/${vid}/mileage`, { miles: 47900, date: '2026-11-01' });
  assert.equal(r.status, 201);
  r = await call('a', 'POST', `/vehicles/${vid}/mileage`, { miles: 100, date: '2026-11-02' });
  assert.equal(r.status, 400, 'odometer cannot go backwards');

  // 4. Upload a repair invoice
  const form = new FormData();
  form.append('vehicleId', vid);
  form.append('kind', 'invoice');
  form.append('file', new Blob([fs.readFileSync('samples/sample-invoice.pdf')], { type: 'application/pdf' }), 'invoice.pdf');
  r = await call('a', 'POST', '/documents', null, form);
  assert.equal(r.status, 201);
  assert.equal(r.data.status, 'pending_review');
  const doc = r.data;
  assert.equal(doc.extraction.total, 461.65);
  assert.equal(doc.extraction.mileage, 48215);
  assert.equal(doc.extraction.lineItems.length, 4);

  // Nothing changes before the user confirms
  r = await call('a', 'GET', `/vehicles/${vid}`);
  assert.equal(r.data.services.length, 0);

  // 5. Confirm the AI-extracted entry (user may edit fields)
  r = await call('a', 'POST', `/documents/${doc.id}/confirm`, { ...doc.extraction, vehicleId: vid });
  assert.equal(r.status, 200);
  assert.ok(r.data.remindersUpdated.some(x => x.title === 'Oil change'));
  r = await call('a', 'POST', `/documents/${doc.id}/confirm`, { ...doc.extraction, vehicleId: vid });
  assert.equal(r.status, 409, 'cannot confirm twice');

  // 6. Expense and service history update
  r = await call('a', 'GET', `/vehicles/${vid}`);
  assert.equal(r.data.services.length, 1);
  assert.equal(r.data.services[0].shop, 'Riverside Auto Care');
  assert.equal(r.data.expenses[0].amount, 461.65);
  assert.equal(r.data.vehicle.currentMiles, 48215);
  const oil = r.data.reminders.find(x => x.title === 'Oil change');
  assert.equal(oil.dueMiles, 53215);
  assert.equal(oil.dueDate, '2027-05-18');

  // 7. Ask the assistant what was done and what is coming up
  r = await call('a', 'POST', '/assistant', { question: 'What was done at my last service?' });
  assert.match(r.data.answer, /brake pads/i);
  assert.equal(r.data.sources[0].type, 'service');
  r = await call('a', 'POST', '/assistant', { question: 'What maintenance is coming up?' });
  assert.match(r.data.answer, /coming up/i);
  assert.match(r.data.answer, /general guideline/i);
  r = await call('a', 'POST', '/assistant', { question: 'When were my brakes last serviced?' });
  assert.match(r.data.answer, /Nov 18, 2026/);
  assert.match(r.data.answer, /professional/i, 'brake questions include a safety note');
});

test('records are private to each account', async () => {
  await call('b', 'POST', '/auth/signup', { email: 'other@example.com', password: 'another pass' });
  const mine = await call('a', 'GET', '/vehicles');
  const vid = mine.data[0].id;
  const r = await call('b', 'GET', `/vehicles/${vid}`);
  assert.equal(r.status, 404);
  const docs = await call('a', 'GET', '/documents');
  const f = await call('b', 'GET', `/documents/${docs.data[0].id}/file`);
  assert.equal(f.status, 404);
});

test('fuel fill-ups give MPG and cost per mile; trends and calendar alerts', async () => {
  const vid = (await call('a', 'GET', '/vehicles')).data[0].id;
  let r = await call('a', 'POST', `/vehicles/${vid}/fuel`, { date: '2026-11-20', miles: 48300, gallons: 10, total: 35, fullTank: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.stats.avgMpg, null, 'one tank is not enough for MPG');
  r = await call('a', 'POST', `/vehicles/${vid}/fuel`, { date: '2026-11-27', miles: 48450, gallons: 4, pricePerGallon: 3.5, fullTank: false });
  assert.equal(r.data.fill.total, 14);
  r = await call('a', 'POST', `/vehicles/${vid}/fuel`, { date: '2026-12-04', miles: 48600, gallons: 6, total: 21, fullTank: true });
  assert.equal(r.data.stats.avgMpg, 30, '300 miles on 10 gallons since the last full tank');
  assert.equal(r.data.stats.fuelCostPerMile, 0.117);
  r = await call('a', 'POST', `/vehicles/${vid}/fuel`, { date: '2026-12-05', miles: 100, gallons: 5, total: 10 });
  assert.equal(r.status, 400, 'odometer cannot go backwards');

  r = await call('a', 'GET', `/vehicles/${vid}`);
  assert.equal(r.data.fuel.length, 3);
  assert.equal(r.data.vehicle.currentMiles, 48600, 'fill-ups update mileage');
  assert.equal(r.data.expenses.filter(e => e.category === 'fuel').length, 3, 'fill-ups are fuel expenses');
  assert.equal(r.data.trend.length, 12);
  assert.equal(r.data.trend.at(-1).byCategory.fuel ?? 0, new Date().toISOString().startsWith('2026-12') ? 21 : 0);
  assert.ok(r.data.reminders.every(x => 'projected' in x));

  const partial = r.data.fuel.find(f => !f.fullTank);
  r = await call('a', 'DELETE', `/fuel/${partial.id}`);
  assert.equal(r.status, 200);
  r = await call('a', 'GET', `/vehicles/${vid}`);
  assert.equal(r.data.fuel.length, 2);
  assert.equal(r.data.expenses.filter(e => e.category === 'fuel').length, 2, 'deleting a fill-up removes its expense');

  r = await call('a', 'GET', '/activity');
  assert.equal(r.data.trend.length, 12);
  r = await call('a', 'GET', '/home');
  assert.ok(Array.isArray(r.data.alerts));

  r = await call('a', 'GET', '/calendar');
  assert.ok(r.data.count > 0);
  assert.match(r.data.ics, /BEGIN:VCALENDAR/);
  assert.match(r.data.ics, /SUMMARY:Oil change - 2019 Toyota Camry/);
  assert.match(r.data.ics, /BEGIN:VALARM/);

  r = await call('b', 'GET', `/vehicles/${vid}`);
  assert.equal(r.status, 404);
  r = await call('b', 'DELETE', `/fuel/${partial.id}`);
  assert.equal(r.status, 404);
});

test('free plan limit, manual expense, export and deletion', async () => {
  let r = await call('a', 'POST', '/vehicles', { make: 'Ford', model: 'F-150' });
  assert.equal(r.status, 402);
  r = await call('a', 'POST', '/account/plan', { plan: 'premium' });
  assert.equal(r.data.user.plan, 'premium');
  r = await call('a', 'POST', '/vehicles', { make: 'Ford', model: 'F-150' });
  assert.equal(r.status, 201);
  r = await call('a', 'POST', '/expenses', { vehicleId: r.data.id, category: 'fuel', amount: '58.20' });
  assert.equal(r.status, 201);

  r = await call('a', 'GET', '/account/export');
  assert.equal(r.data.vehicles.length, 2);
  assert.equal(r.data.services.length, 1);
  assert.ok(!JSON.stringify(r.data).includes('"hash"'), 'export never includes password hash');

  r = await call('a', 'DELETE', '/account', { password: 'wrong' });
  assert.equal(r.status, 401);
  r = await call('a', 'DELETE', '/account', { password: 'correct horse' });
  assert.equal(r.status, 200);
  r = await call('a', 'GET', '/me');
  assert.equal(r.status, 401);
  if (appRef.locals.store.kind === 'file') assert.deepEqual(fs.readdirSync(path.join(dataDir, 'uploads')), [], 'uploaded files are deleted');
  r = await call('a', 'POST', '/auth/login', { email: 'sam@example.com', password: 'correct horse' });
  assert.equal(r.status, 401, 'deleted accounts cannot sign in');
});

test('password reset signs out other sessions and changes the password', async () => {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => { logs.push(a.join(' ')); };
  try { await call('b', 'POST', '/auth/forgot', { email: 'other@example.com' }); } finally { console.log = orig; }
  const token = logs.join('\n').match(/#\/reset\/([a-f0-9]{64})/)?.[1];
  assert.ok(token, 'reset link was produced');
  let r = await call('c', 'POST', '/auth/reset', { token, password: 'brand new pass' });
  assert.equal(r.status, 200);
  r = await call('b', 'GET', '/me');
  assert.equal(r.status, 401, 'old session is signed out');
  r = await call('c', 'POST', '/auth/reset', { token, password: 'again again' });
  assert.equal(r.status, 400, 'reset links are single-use');
  r = await call('b', 'POST', '/auth/login', { email: 'other@example.com', password: 'brand new pass' });
  assert.equal(r.status, 200);
});

test('state-changing requests need the app header', async () => {
  const res = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});
