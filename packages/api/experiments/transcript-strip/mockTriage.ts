// A mock of a recorded session's triage step (discord/voicePipeline.ts triage): the real triage, on a throwaway copy of
// the game's storage whose AI settings point every text feature at one local OpenAI-compatible model. The real game is
// only read. Afterwards the copy is compared with the real campaign, and what triage would have changed is written out:
//   out/mock-triage/<game>-<model>-<time>/SUMMARY.md        each file added, changed or removed, and the model calls made
//   out/mock-triage/<game>-<model>-<time>/changes.diff      every change, line by line
//   out/mock-triage/<game>-<model>-<time>/before/, after/   the files as they are, and as triage would leave them
// The session must be aggregated first (aggregate.ts, or `pnpm --filter api voice aggregate`).
//   (from packages/api)  GAME=<game> SESSION=<session> ADAPT_URL=http://127.0.0.1:8080/v1 ADAPT_MODEL=<model> \
//     node --env-file=.env --import tsx experiments/transcript-strip/mockTriage.ts
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME = process.env.GAME ?? '';
const SESSION = process.env.SESSION ?? '';
const BASE_URL = (process.env.ADAPT_URL ?? 'http://127.0.0.1:8008/v1').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
if (!GAME || !SESSION) { console.log('Set GAME and SESSION.'); process.exit(1); }

const here = path.dirname(fileURLToPath(import.meta.url));
const REAL = path.resolve(here, '../../storage');
const realGame = path.join(REAL, 'campaigns', GAME);
if (!existsSync(path.join(realGame, 'voice', SESSION, 'aggregated.json'))) { console.log('Aggregate the session first.'); process.exit(1); }

// The copy: settings, the game, and the small shared data triage may read. Art, music, logs and other games stay out.
const ROOT = mkdtempSync(path.join(tmpdir(), 'mock-triage-'));
const SKIP_DIRS = new Set(['campaigns', 'autoplay', 'backups', 'creatures', 'icons', 'loading', 'logs', 'music', 'npc-faces', 'props', 'tilesets', 'storyboard-archive', 'saved-adventures', 'bug-reports']);
for (const name of readdirSync(REAL)) {
  if (name.endsWith('.tmp') || SKIP_DIRS.has(name)) continue;
  cpSync(path.join(REAL, name), path.join(ROOT, name), { recursive: true });
}
cpSync(realGame, path.join(ROOT, 'campaigns', GAME), { recursive: true });

// Every text feature the real settings use, plus the strip pass, on the one model. No audio or image work at all.
const config = JSON.parse(readFileSync(path.join(ROOT, 'config.json'), 'utf8')) as { workflows: { type: string; features: string[] }[] } & Record<string, unknown>;
const features = [...new Set([...config.workflows.filter(w => w.type === 'text').flatMap(w => w.features), 'transcriptStrip', 'sessionTriage'])];
config.workflows = [{ id: 'mock', name: 'Mock triage', enabled: true, type: 'text', features,
  // A local server ignores the key, but an inline custom model must have one (providers/index.ts buildChainAdapter).
  models: [{ provider: 'custom', model: MODEL, baseUrl: BASE_URL, apiKey: 'local' }] } as never];
config.devSkipArt = true;
config.devSkipSessionProcessing = false;
writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(config, null, 2));

process.env.STORAGE_ROOT = ROOT;
// The mock's model calls are logged in the copy, not the real usage log. (Errors still go to the real storage/logs:
// logger.ts has no switch.)
process.env.USAGE_LOG_DIR = path.join(ROOT, 'logs');
process.env.NODE_ENV = 'development';
const { triage } = await import('@/discord/voicePipeline.ts');

console.log(`Triage of ${GAME} / ${SESSION} on ${MODEL} (copy at ${ROOT})`);
const started = Date.now();
const result = await triage(GAME, SESSION);
const secs = ((Date.now() - started) / 1000).toFixed(0);
console.log(`Done in ${secs}s`);

// What changed: every file of the game, real against the copy.
const filesOf = (dir: string, rel = ''): string[] => !existsSync(path.join(dir, rel)) ? [] : readdirSync(path.join(dir, rel)).flatMap(name => {
  const r = path.join(rel, name);
  return statSync(path.join(dir, r)).isDirectory() ? filesOf(dir, r) : [r];
});
const mockGame = path.join(ROOT, 'campaigns', GAME);
const before = new Set(filesOf(realGame));
const after = new Set(filesOf(mockGame));
const added = [...after].filter(f => !before.has(f)).sort();
const removed = [...before].filter(f => !after.has(f)).sort();
const changed = [...after].filter(f => before.has(f) && !readFileSync(path.join(realGame, f)).equals(readFileSync(path.join(mockGame, f)))).sort();

const slug = MODEL.replace(/[^\w.-]+/g, '_');
const OUT = path.join(here, 'out', 'mock-triage', `${GAME}-${slug}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
for (const f of [...changed, ...removed]) { mkdirSync(path.dirname(path.join(OUT, 'before', f)), { recursive: true }); cpSync(path.join(realGame, f), path.join(OUT, 'before', f)); }
for (const f of [...changed, ...added]) { mkdirSync(path.dirname(path.join(OUT, 'after', f)), { recursive: true }); cpSync(path.join(mockGame, f), path.join(OUT, 'after', f)); }
mkdirSync(OUT, { recursive: true });
let diff = '';
try {
  diff = execFileSync('git', ['diff', '--no-index', '--no-color', '--', path.join(OUT, 'before'), path.join(OUT, 'after')], { encoding: 'utf8', maxBuffer: 1 << 26 });
} catch (err) { diff = (err as { stdout?: string }).stdout ?? ''; } // git diff exits 1 when there are differences
writeFileSync(path.join(OUT, 'changes.diff'), diff);

const usageDir = path.join(ROOT, 'logs');
const calls = existsSync(usageDir) ? readdirSync(usageDir).filter(f => f.startsWith('usage-')).flatMap(f =>
  readFileSync(path.join(usageDir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { kind?: string; feature?: string; ms?: number; ok?: boolean })) : [];
const list = (xs: string[]) => xs.length ? xs.map(x => `- \`${x}\``).join('\n') : '- (none)';
writeFileSync(path.join(OUT, 'SUMMARY.md'), [
  `# Mock triage: ${GAME} / ${SESSION}`,
  '',
  `Model: \`${MODEL}\` at ${BASE_URL}. ${secs}s. Nothing in the real game was written.`,
  '',
  `Triage result: ${JSON.stringify({ updated: result.updated, created: result.created, cascaded: result.cascaded, skipped: result.skipped ?? false })}`,
  '',
  `## Session notes the Virtual DM would add (${result.notes?.length ?? 0})`,
  '',
  ...(result.notes?.length ? result.notes.map(n => `> ${n.replace(/\n/g, '\n> ')}\n`) : ['(none)']),
  '',
  `## Files added (${added.length})`, '', list(added), '',
  `## Files changed (${changed.length})`, '', list(changed), '',
  `## Files removed (${removed.length})`, '', list(removed), '',
  `## Model calls (${calls.length})`, '',
  ...(calls.length ? calls.map(c => `- ${c.kind ?? c.feature ?? '?'}${c.ok === false ? ' (failed)' : ''}, ${((c.ms ?? 0) / 1000).toFixed(1)}s`) : ['(none logged)']),
  '',
  'Every change line by line: `changes.diff`. Whole files: `before/` (as they are) and `after/` (as triage would leave them).',
].join('\n'));

rmSync(ROOT, { recursive: true, force: true });
console.log(`${added.length} added, ${changed.length} changed, ${removed.length} removed -> ${OUT}`);
