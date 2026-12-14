// Stripe subscription flow against a fake Stripe client: checkout, return,
// portal, webhooks (signature checked) and cancellation on account deletion.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { stubProvider } from '../server/ai/stub.js';

const calls = [];
let userId;
const sub = (status, price = 'price_vos_premium_yearly') => ({
  id: 'sub_1', status, customer: 'cus_1', metadata: { userId }, cancel_at_period_end: false,
  items: { data: [{ price: { id: price }, current_period_end: 1900000000 }] },
});
const fakeStripe = {
  prices: {
    list: async () => ({ data: [] }),
    create: async p => ({ id: 'price_' + p.lookup_key, product: 'prod_' + p.lookup_key, lookup_key: p.lookup_key }),
  },
  products: { create: async () => ({ id: 'prod_x' }) },
  webhookEndpoints: {
    create: async p => { calls.push(['webhook', p.url]); return { id: 'we_1', secret: 'whsec_x' }; },
    retrieve: async () => ({ status: 'enabled' }),
  },
  customers: {
    create: async p => { calls.push(['customer', p.metadata.userId]); return { id: 'cus_1' }; },
    del: async id => { calls.push(['delete', id]); return { deleted: true }; },
  },
  checkout: { sessions: {
    create: async p => { calls.push(['checkout', p.line_items[0].price, p.success_url]); return { url: 'https://checkout.stripe.test/s' }; },
    retrieve: async () => ({ client_reference_id: userId, subscription: sub('active') }),
  } },
  billingPortal: { sessions: { create: async () => ({ url: 'https://billing.stripe.test/p' }) } },
  subscriptions: { retrieve: async () => sub('active') },
  webhooks: { constructEvent: (raw, sig, secret) => { if (sig !== 'good' || secret !== 'whsec_x') throw new Error('bad'); return JSON.parse(raw); } },
};

let server, base, dataDir, appRef, cookie;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vos-bill-'));
  appRef = await createApp({ dataDir, databaseUrl: '', ai: stubProvider, production: false, publicUrl: 'https://cars.example.test', stripeClient: fakeStripe });
  await new Promise(r => { server = appRef.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await appRef.locals.store.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(method, p, body, headers = {}) {
  const res = await fetch(base + p, {
    method, redirect: 'manual',
    headers: { 'X-Requested-With': 'vehicle-os', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, location: res.headers.get('location') };
}

test('subscribe, manage, webhook sync and cancel on deletion', async () => {
  assert.deepEqual(calls[0], ['webhook', 'https://cars.example.test/stripe/webhook'], 'webhook registered on start');
  let r = await call('POST', '/api/auth/signup', { email: 'pay@example.com', password: 'long enough' });
  userId = r.data.user.id;
  r = await call('GET', '/api/config');
  assert.equal(r.data.billing.enabled, true);

  r = await call('POST', '/api/account/plan', { plan: 'premium' });
  assert.equal(r.data.redirect, 'https://checkout.stripe.test/s');
  assert.deepEqual(calls.find(c => c[0] === 'checkout').slice(0, 2), ['checkout', 'price_vos_premium_yearly']);
  r = await call('GET', '/api/me');
  assert.equal(r.data.user.plan, 'free', 'nothing changes until payment');

  r = await call('GET', '/billing/return?session_id=cs_test_123');
  assert.equal(r.status, 303);
  r = await call('GET', '/api/me');
  assert.equal(r.data.user.plan, 'premium');
  assert.equal(r.data.user.subscription.status, 'active');

  r = await call('POST', '/api/account/plan', { plan: 'family' });
  assert.equal(r.data.redirect, 'https://billing.stripe.test/p', 'subscribers change plan in the portal');

  const event = JSON.stringify({ type: 'customer.subscription.updated', data: { object: sub('active', 'price_vos_family_yearly') } });
  r = await call('POST', '/stripe/webhook', event, { 'Stripe-Signature': 'forged' });
  assert.equal(r.status, 400, 'unsigned webhooks are rejected');
  r = await call('POST', '/stripe/webhook', event, { 'Stripe-Signature': 'good' });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/me')).data.user.plan, 'family');

  const ended = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: sub('canceled') } });
  await call('POST', '/stripe/webhook', ended, { 'Stripe-Signature': 'good' });
  assert.equal((await call('GET', '/api/me')).data.user.plan, 'free');

  r = await call('DELETE', '/api/account', { password: 'long enough' });
  assert.equal(r.status, 200);
  assert.ok(calls.some(c => c[0] === 'delete' && c[1] === 'cus_1'), 'Stripe customer deleted with the account');
});
