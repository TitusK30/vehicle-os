// Picks the AI provider. Claude is used when credentials are configured;
// otherwise the offline provider keeps the whole app usable with no setup.
import { claudeProvider } from './claude.js';
import { stubProvider } from './stub.js';

export function pickProvider(env = process.env) {
  const choice = (env.AI_PROVIDER || '').toLowerCase();
  if (choice === 'stub' || choice === 'offline') return stubProvider;
  if (choice === 'claude' || env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return withFallback(claudeProvider);
  return stubProvider;
}

// If the AI call fails (network, quota), fall back to offline so the user is never stuck.
function withFallback(p) {
  return {
    ...p,
    async extractDocument(args) {
      try { return await p.extractDocument(args); }
      catch (e) { console.warn('[ai] extraction failed, using offline reader:', e.message); return { ...(await stubProvider.extractDocument(args)), aiError: true }; }
    },
    async answer(args) {
      try { return await p.answer(args); }
      catch (e) { console.warn('[ai] assistant failed, using offline answers:', e.message); return { ...(await stubProvider.answer(args)), aiError: true }; }
    },
  };
}
