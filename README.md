# Vehicle OS (MVP)

One calm, intelligent place to own your car. This is the first working version of the product described in the Vehicle OS handoff: a cross-brand garage with maintenance reminders, service history, expenses, a digital glovebox, AI invoice capture with user confirmation, and an assistant that answers from your own records.

**Live website:** see [DEPLOY.md](DEPLOY.md) for the one-time setup (Render + Supabase + Stripe + Anthropic). After that, every merge to `main` deploys automatically once the tests pass.

## Run it locally

You need [Node.js](https://nodejs.org) 20.12 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000 on your computer or phone. No other setup is needed: without an AI key the app runs in **Offline mode**, which reads text-based PDF and text invoices and answers common questions from your records.

### Turn on Claude (optional)

To read photos and scanned invoices and answer open-ended questions, give the app Claude credentials:

```bash
ant auth login        # or: export ANTHROPIC_API_KEY=sk-ant-...
AI_PROVIDER=claude npm start
```

Or copy `.env.example` to `.env` and fill it in. If an AI call fails, the app falls back to Offline mode instead of getting stuck.

### Try the full flow in two minutes

1. Create an account.
2. Add a vehicle (enter a VIN and tap **Look up**, or type year, make and model).
3. Tap **Mileage** and record the odometer.
4. Tap **Add an invoice or receipt** and choose `samples/sample-invoice.pdf`.
5. Review what was read, fix anything, and tap **Save to history**.
6. See the service, the expense, the new mileage and rescheduled reminders on the vehicle page and in **Activity**.
7. Open **Assistant** and ask "What was done at my last service?" or "What maintenance is coming up?"

## Phone edition (no laptop needed)

`phone/vehicle-os.html` is the same app as one self-contained page with no server. It is published as a Claude artifact, so it opens on a phone through claude.ai. Records are saved to the viewer's own account (artifact `db`, private per person) with a backup on the device, and Claude reads invoice photos and answers questions through the page's `sample` capability.

```bash
node scripts/build-phone.mjs   # rebuilds phone/vehicle-os.html from public/ and server/ helpers
```

Differences from the server edition: no accounts or billing, and original invoice files are not kept (only what you confirm). Data is copied out with **Profile → Copy all my records**.

- **VIN lookup:** hosted pages can't call other sites, so the phone edition can't reach NHTSA. It reads the year and maker from the VIN itself (and checks the check digit), then asks Claude through `sample` for model, trim and engine, which the app labels as a best guess to check.
- **Reminders:** hosted pages can't send push notifications. Due and coming-up items show as an alert card on Home, and **Calendar alerts** saves an `.ics` file (via the `downloads` capability) that adds each reminder to the phone's Calendar with an alert a week before and on the day. Re-add it after rescheduling.

## Test

```bash
npm test
```

The tests run that exact flow against the real API, plus checks for account privacy, plan limits, export, deletion and request-origin protection.

## What's in the MVP

| Spec must-have | Where |
|---|---|
| Account creation and secure login | Email + password (scrypt), hashed httpOnly session tokens, sign-in rate limits, password reset by email, `server/auth.js` |
| Add vehicle manually or by VIN | NHTSA vPIC VIN decoding (free, no key), `server/vin.js`, with an offline fallback (year and maker from the VIN) in `server/insights.js` |
| Multiple vehicles / free-plan limit | Free: 1, Premium: 5, Family: 10 |
| Mileage tracking | Per-vehicle readings; odometer can't go backwards |
| Maintenance schedule and custom reminders | General guidelines (clearly labeled, not OEM), custom reminders, done / snooze / not applicable |
| Service-history timeline | Vehicle page and Activity tab |
| Expense tracking | Fuel, insurance, registration, loan, parking, tolls, repairs, maintenance |
| Document / photo / PDF upload | Private per-account storage, served only to the owner |
| AI invoice extraction with confirmation | Nothing changes until you tap **Save to history**; uncertain fields are highlighted |
| Assistant grounded in your records | Cites the records it used; safety note on brakes, tires, steering and similar |
| Simple ownership cost summary | This month, past 12 months, monthly average (once there's enough data), cost per mile |
| Fuel tracking | Fill-ups (gallons, total or price per gallon, full or partial tank). MPG uses the full-to-full method; fuel cost per mile; each fill-up is also a fuel expense and a mileage reading |
| Spending trends | Monthly bar chart and by-category bars on the vehicle page and in Activity (tap a bar for its value, or view as a table) |
| Reminder alerts | Due-soon alert card on Home, estimated due dates for mileage-based items from your driving pace, and calendar (.ics) export with alerts |
| Subscription and account management | Stripe Checkout + Customer Portal + webhooks (`server/billing.js`), AI fair-use allowance per plan |
| Data export and deletion | JSON export of everything; password-confirmed deletion removes records and files and deletes the Stripe customer |
| Installable app | Web app manifest, icons and a network-first service worker (`public/sw.js`) |
| Privacy | `/privacy` and `/terms` pages, private `vos` database schema, security headers (CSP, HSTS) |

## How it's built

- **Server:** Node + Express (`server/`). `server/store.js` uses Postgres when `DATABASE_URL` is set (Supabase in production) and a JSON file otherwise. Each request loads only the signed-in account's records into a view (`server/db.js`) and saves changes in one transaction before replying.
- **Web app:** plain HTML/CSS/JS, no build step (`public/`). Mobile-first, bottom navigation (Home, Garage, Activity, Assistant, Profile), light and dark themes, reduced-motion support.
- **AI:** `server/ai/` has one interface with two providers. `claude.js` uses Claude (`claude-opus-5-5`, structured JSON output) for invoice reading and answers. `stub.js` is the offline provider.

### Still to come

- **Household sharing** for the Family plan (today Family means more vehicles and more AI).
- **Maintenance data:** general guideline intervals in `server/maintenance.js`, labeled as such everywhere. Swap in a licensed OEM schedule provider later.
- **Email verification** at sign-up, error monitoring and scheduled database backups (Supabase's paid plan adds daily backups).
