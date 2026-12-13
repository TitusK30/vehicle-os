# Putting Vehicle OS online

Vehicle OS runs as one website that works on phones and computers, and can be added to a phone's home screen like an app. Four free accounts power it:

| Service | What it does | Cost to start |
|---|---|---|
| **Render** | Runs the website. Redeploys by itself every time `main` changes and the tests pass. | Free (sleeps after 15 idle minutes; the first visit after that takes about a minute). $7/month "Starter" keeps it always on. |
| **Supabase** | The database: accounts, records and uploaded invoices, private per account and encrypted at rest. | Free (500 MB). |
| **Stripe** | Subscriptions: Premium $39.99/yr, Family $69.99/yr. Starts in test mode, so no real charges. | Free; a fee per real payment later. |
| **Anthropic** | Claude reads invoices and answers questions. | Pay as you go; set a monthly limit. |

## One-time setup (about 15 minutes)

Do these in order. Keep a note open to paste the three values you'll collect.

**1. Database (Supabase)**
1. Go to [supabase.com](https://supabase.com) → **Start your project** → sign in with GitHub.
2. **New project**. Name: `vehicle-os`. Click **Generate a password** and copy it into your note. Region: **East US (North Virginia)**. Create.
3. When it's ready, click **Connect** at the top. Under **Transaction pooler**, copy the connection string (it starts with `postgresql://postgres.` and ends with `:6543/postgres`).
4. In your note, replace `[YOUR-PASSWORD]` in that string with the password from step 2. This is your **DATABASE_URL**.

**2. AI (Anthropic)**
1. Go to [console.anthropic.com](https://console.anthropic.com) and sign up.
2. **Billing** → add a card and some credit (for example $10). Under **Limits**, set a monthly spend limit you're comfortable with.
3. **API keys** → **Create key** → copy it (starts with `sk-ant-`). This is your **ANTHROPIC_API_KEY**.

**3. Payments (Stripe, test mode)**
1. Go to [dashboard.stripe.com/register](https://dashboard.stripe.com/register) and sign up. You don't need to activate payments yet.
2. Make sure **Test mode** is on, then open **Developers → API keys** and reveal the **Secret key** (starts with `sk_test_`). This is your **STRIPE_SECRET_KEY**.

The app creates the Premium and Family prices and its own webhook in Stripe automatically on first start.

**4. Hosting (Render)**
1. Go to [dashboard.render.com](https://dashboard.render.com) and sign up with GitHub.
2. **New → Blueprint**. Connect GitHub when asked and allow access to `TitusK30/vehicle-os`. Pick that repository.
3. Render reads `render.yaml` and asks for the secret values. Paste **DATABASE_URL**, **ANTHROPIC_API_KEY** and **STRIPE_SECRET_KEY**. Leave **RESEND_API_KEY** empty for now. For **SUPPORT_EMAIL**, put the address people should write to about privacy or billing.
4. Click **Apply**. The first deploy takes a few minutes. Your site's address appears at the top of the service page (like `https://vehicle-os.onrender.com`).

**5. Try it**
1. Open the address on your phone, create an account and add a car.
2. Profile → **Upgrade** → pay with test card `4242 4242 4242 4242`, any future date, any CVC. You come back on Premium.
3. Add it to your home screen: iPhone Safari → Share → **Add to Home Screen**. Android Chrome → menu → **Install app**.

## Shipping updates

Merge to `main`. GitHub runs the tests, and when they pass Render deploys the new version automatically, usually within a few minutes. Open copies of the app pick it up on their next load. Nothing else to do.

If a deploy ever breaks something, open the service in Render → **Events** → pick the last good deploy → **Rollback**.

## Later, when you're ready

- **Password reset emails:** sign up at [resend.com](https://resend.com), verify a domain you own, create an API key, and add `RESEND_API_KEY` and `MAIL_FROM` (like `Vehicle OS <hello@yourdomain.com>`) in Render → Environment. Until then the "Forgot your password?" link stays hidden.
- **Your own domain:** Render → Settings → Custom Domains, then set `PUBLIC_URL` to it in Environment.
- **Always on:** Render → Settings → Instance type → Starter.
- **Real payments:** activate your Stripe account, then replace `STRIPE_SECRET_KEY` with the live key (`sk_live_`). Live prices and webhook are created automatically on the next start.
- **Lower AI cost:** set `CLAUDE_MODEL=claude-sonnet-5-5` in Render → Environment.

## How the pieces fit

- `server/store.js`: Postgres when `DATABASE_URL` is set, a local JSON file otherwise. Tables live in a private `vos` schema with row level security on, so Supabase's public API can't reach them; only the server can.
- Each request loads only the signed-in account's records, and saves changes in one transaction before replying.
- Uploaded files are stored in the database, keyed by owner. Large photos are resized in the browser before upload.
- `server/billing.js`: Stripe Checkout, Customer Portal and webhooks. The plan also syncs when someone returns from Checkout, so it works even before the webhook arrives.
- AI fair use: monthly requests per plan (Free 15, Premium 200, Family 500) and a short burst limit per person.
