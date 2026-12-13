// Stripe subscriptions: Checkout to subscribe, the Customer Portal to change
// plan, update the card or cancel, and webhooks to keep the plan in sync.
//
// Only STRIPE_SECRET_KEY is required. On start the server creates the products
// and yearly prices it needs (found again later by lookup key), and, when it
// knows its public URL, registers its own webhook endpoint and keeps the signing
// secret in the database. STRIPE_WEBHOOK_SECRET overrides that if you prefer
// to create the endpoint by hand.
import { createView } from './db.js';

const PRICE_KEYS = { premium: 'vos_premium_yearly', family: 'vos_family_yearly' };
const LIVE_STATUSES = ['active', 'trialing', 'past_due'];
const EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];

export function createBilling({ store, plans, secretKey = process.env.STRIPE_SECRET_KEY, publicUrl, webhookSecret = process.env.STRIPE_WEBHOOK_SECRET, client } = {}) {
  if (!secretKey && !client) return { enabled: false, testMode: false, init: async () => {} };

  let stripe = client;
  const prices = {}; // plan -> { id, product }
  let signingSecret = webhookSecret || null;
  const testMode = !secretKey || secretKey.startsWith('sk_test') || secretKey.startsWith('rk_test');
  const base = origin => (publicUrl || origin || '').replace(/\/$/, '');

  async function init() {
    if (!stripe) {
      const { default: Stripe } = await import('stripe');
      stripe = new Stripe(secretKey, { appInfo: { name: 'Vehicle OS' } });
    }
    const found = await stripe.prices.list({ lookup_keys: Object.values(PRICE_KEYS), active: true, limit: 10 });
    for (const [plan, key] of Object.entries(PRICE_KEYS)) {
      let price = found.data.find(p => p.lookup_key === key);
      if (!price) {
        const product = await stripe.products.create({ name: `Vehicle OS ${plans[plan].name}`, metadata: { plan } });
        price = await stripe.prices.create({
          product: product.id, currency: 'usd', unit_amount: Math.round(plans[plan].price * 100),
          recurring: { interval: 'year' }, lookup_key: key, metadata: { plan },
        });
        console.log(`[billing] created Stripe price for ${plan}: ${price.id}`);
      }
      prices[plan] = { id: price.id, product: typeof price.product === 'string' ? price.product : price.product.id };
    }
    if (!signingSecret) await ensureWebhook();
  }

  async function ensureWebhook() {
    const url = base() && `${base()}/stripe/webhook`;
    if (!url?.startsWith('https://')) { console.warn('[billing] no public https URL yet, so no webhook; plans still sync when people return from checkout.'); return; }
    const saved = await store.getSetting('stripe_webhook');
    if (saved?.url === url && saved.secret) {
      try {
        const ep = await stripe.webhookEndpoints.retrieve(saved.id);
        if (ep.status === 'enabled') { signingSecret = saved.secret; return; }
      } catch { /* deleted in the dashboard: make a new one */ }
    }
    const ep = await stripe.webhookEndpoints.create({ url, enabled_events: EVENTS, description: 'Vehicle OS (created automatically)' });
    await store.setSetting('stripe_webhook', { id: ep.id, url, secret: ep.secret });
    signingSecret = ep.secret;
    console.log(`[billing] registered Stripe webhook ${url}`);
  }

  const planOfPrice = priceId => Object.keys(prices).find(p => prices[p].id === priceId)
    || Object.keys(PRICE_KEYS).find(p => PRICE_KEYS[p] === priceId);

  // Bring one account's plan in line with a Stripe subscription.
  async function applySubscription(sub) {
    const userId = sub.metadata?.userId;
    if (!userId) return;
    const db = createView(store, await store.loadUser(userId));
    const user = db.get('users', u => u.id === userId);
    if (!user) return;
    const live = LIVE_STATUSES.includes(sub.status);
    // An old, ended subscription must not undo a newer one.
    if (!live && user.stripeSubscriptionId && user.stripeSubscriptionId !== sub.id) return;
    const item = sub.items?.data?.[0];
    const plan = live ? planOfPrice(item?.price?.id) || planOfPrice(item?.price?.lookup_key) || user.plan : 'free';
    db.update('users', user.id, {
      plan, stripeCustomerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
      stripeSubscriptionId: sub.id, subscriptionStatus: sub.status,
      renewsAt: (item?.current_period_end ?? sub.current_period_end) ? new Date((item?.current_period_end ?? sub.current_period_end) * 1000).toISOString() : null,
      cancelAtPeriodEnd: !!sub.cancel_at_period_end,
    });
    await db.commit();
  }

  async function customerFor(db, user) {
    if (user.stripeCustomerId) return user.stripeCustomerId;
    const c = await stripe.customers.create({ email: user.email, name: user.name, metadata: { userId: user.id } });
    db.update('users', user.id, { stripeCustomerId: c.id });
    return c.id;
  }

  return {
    enabled: true,
    testMode,
    init,
    async checkout(db, user, plan, origin) {
      if (!prices[plan]) throw new Error('Unknown plan.');
      const customer = await customerFor(db, user);
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription', customer, client_reference_id: user.id,
        line_items: [{ price: prices[plan].id, quantity: 1 }],
        subscription_data: { metadata: { userId: user.id, plan } },
        allow_promotion_codes: true,
        success_url: `${base(origin)}/billing/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${base(origin)}/#/profile`,
      });
      return session.url;
    },
    async portal(user, origin) {
      if (!user.stripeCustomerId) throw new Error('You don’t have a paid plan yet.');
      const params = { customer: user.stripeCustomerId, return_url: `${base(origin)}/#/profile` };
      try { return (await stripe.billingPortal.sessions.create(params)).url; }
      catch (e) {
        if (!/configuration/i.test(e.message)) throw e;
        // A brand-new Stripe account has no portal settings yet: create them.
        const cfg = await stripe.billingPortal.configurations.create({
          business_profile: { headline: 'Manage your Vehicle OS plan' },
          features: {
            invoice_history: { enabled: true },
            payment_method_update: { enabled: true },
            customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
            subscription_cancel: { enabled: true, mode: 'at_period_end' },
            subscription_update: {
              enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations',
              products: Object.values(prices).map(p => ({ product: p.product, prices: [p.id] })),
            },
          },
        });
        return (await stripe.billingPortal.sessions.create({ ...params, configuration: cfg.id })).url;
      }
    },
    // Called when someone comes back from Checkout, so the plan updates even
    // before (or without) the webhook.
    async completeCheckout(sessionId) {
      const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['subscription'] });
      if (s.subscription && typeof s.subscription === 'object') await applySubscription(s.subscription);
      return s.client_reference_id;
    },
    async webhook(rawBody, signature) {
      if (!signingSecret) throw Object.assign(new Error('Webhook secret not configured.'), { status: 400 });
      let event;
      try { event = stripe.webhooks.constructEvent(rawBody, signature, signingSecret); }
      catch { throw Object.assign(new Error('Invalid signature.'), { status: 400 }); }
      const obj = event.data.object;
      if (event.type === 'checkout.session.completed' && obj.subscription) {
        await applySubscription(await stripe.subscriptions.retrieve(obj.subscription));
      } else if (event.type.startsWith('customer.subscription.')) {
        await applySubscription(obj);
      }
    },
    // Account deletion: deleting the Stripe customer cancels any subscription
    // right away and removes their details from Stripe's active records.
    async deleteCustomer(user) {
      if (!user.stripeCustomerId) return;
      try { await stripe.customers.del(user.stripeCustomerId); }
      catch (e) { if (e.code !== 'resource_missing') throw e; }
    },
  };
}
