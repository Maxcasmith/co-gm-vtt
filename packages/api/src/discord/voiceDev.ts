// Development: run each step after a recorded session's end by hand (docs/CO-GM.md "Discord bot"; voicePipeline.ts).
// Talks to the running API's dev routes (routes.ts), so the steps use its AI workflow settings, as at a real session end.
//   pnpm --filter api voice list <game>
//   pnpm --filter api voice aggregate|triage|cleanup <game> <session>
// API_URL picks the API (default http://localhost:3001).

const API = (process.env.API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
const [step, game, session] = process.argv.slice(2);
const USAGE = 'Usage: pnpm --filter api voice list <game> | voice aggregate|triage|cleanup <game> <session>';

if (!game || (step !== 'list' && !session) || !['list', 'aggregate', 'triage', 'cleanup'].includes(step ?? '')) {
  console.log(USAGE);
  process.exit(1);
}

const base = `${API}/api/campaigns/${encodeURIComponent(game)}/discord/dev/voice`;
const res = step === 'list'
  ? await fetch(base)
  : await fetch(`${base}/${encodeURIComponent(session!)}/${step}`, { method: 'POST' });
const body = await res.json().catch(() => ({})) as unknown;
if (!res.ok) {
  console.error(`${step} failed (${res.status}): ${(body as { error?: string }).error ?? 'no reason given'}`);
  process.exit(1);
}
console.log(JSON.stringify(step === 'list' ? body : (body as { result?: unknown }).result, null, 2));
