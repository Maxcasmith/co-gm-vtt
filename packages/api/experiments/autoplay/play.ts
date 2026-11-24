// Autoplay free play (docs/AUTOPLAY-PLAN.md): a bot plays a throwaway copy of a saved adventure against the real game,
// in this process, on the local model only — then the session is audited (audit.ts detectors + judge.ts) and a report
// written. Scripted scenarios are scenario.ts; both run on runner.ts. From packages/api:
//   npx tsx experiments/autoplay/play.ts
// Env: ADVENTURE (veyr) · CHAR (a file in characters/, default Ifrit) · PERSONA (personas.ts; random) · TURNS (40, the
// bot's lines) · END (1: end the session so hydration runs too; 0: stop without) · JUDGE (1) · KEEP (0: delete the scratch
// campaign afterwards) · FIGHTS (0: fights and dungeons skipped as won; 1: played) · TURN_TIMEOUT (secs the DM gets per
// reply, 300) · LOCAL_MODEL (openai/gpt-oss-20b).
// LLM_STUB=1 is a dry run of the plumbing: the game's models are the stub, the bot says canned lines, no judge.
// Nothing paid runs: localOnly.ts points every feature at the local model and blanks the API keys, and refuses to start
// if that didn't hold.
import path from 'node:path';
import { LLM_STUB } from '@/providers/stub.ts';
import { pickPersona } from './personas.ts';
import { crashed, shutdown, startGame } from './runner.ts';

const env = (k: string, d: string) => process.env[k] ?? d;
const ADVENTURE = env('ADVENTURE', 'veyr');
const CHAR = env('CHAR', 'Ifrit');
const PERSONA = pickPersona(process.env.PERSONA);
const TURNS = Number(env('TURNS', '40'));
const END = env('END', '1') !== '0';
const KEEP = env('KEEP', '0') === '1';

const game = await startGame({ adventure: ADVENTURE, char: CHAR, persona: PERSONA, label: ADVENTURE });
let turns = 0;
try {
  await game.start();
  while (turns < TURNS) {
    const busy = await game.upkeep();
    if (busy === 'over') break;
    if (busy) continue;
    turns++;
    const line = await game.botLine();
    if (line) await game.say(line);
  }
} catch (err) {
  game.extra.push(crashed(game.slug, err));
  console.error(err);
}
const { findings, fresh, dir } = await game.finish({
  end: END, judge: env('JUDGE', '1') !== '0' && !LLM_STUB, keep: KEEP,
  dirName: `run-${game.slug.replace(/^__autoplay-/, '')}`, key: `autoplay-${ADVENTURE}`,
  headline: `${ADVENTURE} as ${CHAR} (${PERSONA}) · ${turns} turns`,
});
console.log(`[autoplay] ${findings.length} finding(s), ${fresh.length} new — ${path.join(dir, 'report.md')}`);
shutdown();
