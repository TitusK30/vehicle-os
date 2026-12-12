import fs from 'node:fs';
// Load .env if present (no dependency needed on Node 20.12+).
if (fs.existsSync('.env') && process.loadEnvFile) process.loadEnvFile('.env');

const { createApp } = await import('./app.js');
const { pickProvider } = await import('./ai/index.js');

const port = Number(process.env.PORT) || 3000;
const ai = pickProvider();
createApp({ ai }).listen(port, () => {
  console.log(`\n  Vehicle OS is running at http://localhost:${port}`);
  console.log(`  AI: ${ai.label}${ai.name === 'offline' ? ' (set ANTHROPIC_API_KEY or AI_PROVIDER=claude to use Claude)' : ''}\n`);
});
