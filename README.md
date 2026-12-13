# Vehicle OS (MVP)

One calm, intelligent place to own your car. This is the first working version of the product described in the Vehicle OS handoff: a cross-brand garage with maintenance reminders, service history, expenses, a digital glovebox, AI invoice capture with user confirmation, and an assistant that answers from your own records.

## Run it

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
| Account creation and secure login | Email + password (scrypt), httpOnly session cookies, `server/auth.js` |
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
| Subscription and account management | Plan picker with AI fair-use allowance; billing stubbed |
| Data export and deletion | JSON export of everything; password-confirmed deletion removes records and files |

## How it's built

- **Server:** Node + Express (`server/`). A small JSON-file datastore (`server/db.js`) keeps it zero-setup; every read and write goes through it, so moving to Postgres or Supabase is contained.
- **Web app:** plain HTML/CSS/JS, no build step (`public/`). Mobile-first, bottom navigation (Home, Garage, Activity, Assistant, Profile), light and dark themes, reduced-motion support.
- **AI:** `server/ai/` has one interface with two providers. `claude.js` uses Claude (`claude-opus-5-5`, structured JSON output) for invoice reading and answers. `stub.js` is the offline provider.

### Stubbed for now

- **Billing:** plan changes are instant and free. Stripe Checkout and the customer portal go in `POST /api/account/plan`.
- **Maintenance data:** general guideline intervals in `server/maintenance.js`, labeled as such everywhere. Swap in a licensed OEM schedule provider later.
- **Auth provider:** local accounts. The `authModule` interface can wrap Supabase Auth or similar.

### Before inviting real users

Host behind HTTPS (cookies become `Secure` when `NODE_ENV=production`), move data and files to a managed database and encrypted object storage, add rate limiting on sign-in, password reset by email, error monitoring, and backups.
