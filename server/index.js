import fs from 'node:fs';
// Load .env if present (no dependency needed on Node 20.12+).
if (fs.existsSync('.env') && process.loadEnvFile) process.loadEnvFile('.env');

const { createApp } = await import('./app.js');
const { pickProvider } = await import('./ai/index.js');

const port = Number(process.env.PORT) || 3000;
const ai = pickProvider();
const app = await createApp({ ai });
const server = app.listen(port, () => {
  console.log(`\n  Vehicle OS is running at http://localhost:${port}`);
  console.log(`  Data: ${app.locals.store.kind === 'postgres' ? 'Postgres (DATABASE_URL)' : 'local file in ./data'}`);
  console.log(`  Billing: ${app.locals.billing.enabled ? `Stripe${app.locals.billing.testMode ? ' (test mode)' : ''}` : 'off (set STRIPE_SECRET_KEY)'}`);
  console.log(`  AI: ${ai.label}${ai.name === 'offline' ? ' (set ANTHROPIC_API_KEY to use Claude)' : ''}\n`);
});

// Finish in-flight requests on deploys/restarts.
const stop = () => server.close(async () => { await app.locals.store.close(); process.exit(0); });
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
