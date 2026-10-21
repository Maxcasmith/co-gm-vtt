// PROBE — boss generation, scored. Generates N bosses on the local model from Castle Black's own story (the same text
// the Pale Count was written from) through testBattle/bosses.ts generateBoss, scores each on yes/no checks, then
// deletes them. Before/after numbers for any change to the boss pipeline.
//   npx tsx experiments/boss-gen/score.ts   (from packages/api)   N=5 EFFORT=low
process.env.LLM_STUB = '1';
import { readFileSync, writeFileSync } from 'fs';
import type { EnemyAction, EnemyStatBlock } from 'shared';
const { generateBoss, readBoss, deleteBoss } = await import('@/testBattle/bosses.ts');
const { setbackCount } = await import('@/combat/setback.ts');
const { bossCr } = await import('@/combat/dice.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const complete = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const adapter = { complete, stream: (p: string) => complete(p), chat: () => { throw new Error('unused'); }, validateKey: async () => true };

const CB = 'storage/campaigns/castle-black-19-10-26-14-45';
const story = `The boss of this story.\n\n${(JSON.parse(readFileSync(`${CB}/world.json`, 'utf-8')) as { scenarioSynopsis: string }).scenarioSynopsis}\n\nLore:\n${readFileSync(`${CB}/lore.md`, 'utf-8')}`;
// Words only this story has — a line that uses one was written from it.
const STORY_WORDS = (process.env.STORY_WORDS ?? 'tithe,valley,candle,new moon,ledger,daughter,miller,castle black,vaelmont,corvin,thorned rose,onyx,dawnbringer,dawnguard').split(',');
const PARTY = 4, LEVEL = 1;

// Every action name the shared catalogue already holds — a boss that comes out with one borrowed it from a template.
const CATALOGUE_ACTIONS = new Set<string>();
(function walk(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  const sb = (node as { statBlock?: EnemyStatBlock }).statBlock;
  if (sb) { for (const a of sb.actions ?? []) CATALOGUE_ACTIONS.add(a.name.toLowerCase()); return; }
  Object.values(node).forEach(walk);
})(JSON.parse(readFileSync('storage/creature-catalogue.json', 'utf-8')));
// …or from a role template's example actions, which the stats prompt shows the model.
for (const t of Object.values(JSON.parse(readFileSync('src/combat/ai/roleTemplates.json', 'utf-8')) as Record<string, { exampleActions: EnemyAction[] }>)) for (const a of t.exampleActions) CATALOGUE_ACTIONS.add(a.name.toLowerCase());

const avg = (f: string) => [...f.replace(/\s/g, '').matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)].reduce((s, m) => s + (m[2] ? Number(m[1] || 1) * (Number(m[2]) + 1) / 2 : Number(m[3] ?? 0)), 0);
const hasEffect = (a: EnemyAction) => a.kind === 'aoe' ? !!a.damage : a.kind === 'debuff' ? !!(a.rollPenaltyDie || a.acPenalty) : a.kind === 'buff' ? !!(a.rollBonusDie || a.acBonus) : a.kind === 'heal' ? !!a.healFormula : true;
const GENERIC = /^(slam|strike|claw|bite|punch|attack|melee attack|ranged attack)$/i;

function score(b: EnemyStatBlock): Record<string, boolean> {
  const own = Math.max(0, ...(b.actions ?? []).filter(a => a.kind === 'aoe').map(a => avg((a as { damage: string }).damage)), ...b.attacks.map(a => avg(a.damage)));
  const pieces = b.battlefieldActions ?? [];
  const allActions = [...(b.actions ?? []), ...(b.movesets ?? []).flatMap(m => m.actions)];
  const told = [...(b.setbacks ?? []).map(s => s.line), b.loot?.description ?? '', b.loot?.found ?? '', ...pieces.map(p => p.telegraph)].join(' ').toLowerCase();
  return {
    'cr is the budget\'s': b.cr === bossCr(PARTY, LEVEL),
    'own attacks (not generic)': b.attacks.some(a => !GENERIC.test(a.name.trim())),
    '2+ attacks': b.attacks.length >= 2,
    'no borrowed actions': !(b.actions ?? []).some(a => CATALOGUE_ACTIONS.has(a.name.toLowerCase())),
    'a set piece does more than damage': pieces.some(p => !!p.condition || !!p.moveFt),
    '2+ set pieces': pieces.length >= 2,
    'set pieces beat its own hits': pieces.length > 0 && pieces.every(p => avg(p.damage) >= own),
    'set piece shapes differ': new Set(pieces.map(p => p.shape)).size === pieces.length && pieces.length > 1,
    'setbacks for its cr': (b.setbacks?.length ?? 0) === setbackCount(b.cr),
    'a moveset per setback': (b.movesets?.length ?? 0) === (b.setbacks?.length ?? 0) && (b.setbacks?.length ?? 0) > 0,
    'every action has an effect': allActions.length > 0 && allActions.every(hasEffect),
    'loot with 1-2 extras': !!b.loot && (b.loot.extras?.length ?? 0) >= 1 && (b.loot.extras?.length ?? 0) <= 2,
    'a weakness': !!b.weakness,
    'lines use the story': STORY_WORDS.some(w => told.includes(w)),
  };
}

const n = Number(process.env.N ?? 5);
const totals: Record<string, number> = {};
const rows: string[] = [];
for (let i = 0; i < n; i++) {
  const t0 = Date.now();
  try {
    const entry = await generateBoss(story, PARTY, LEVEL, () => {}, () => {}, adapter);
    const b = await readBoss(entry.id);
    await deleteBoss(entry.id);
    const s = score(b);
    for (const [k, v] of Object.entries(s)) totals[k] = (totals[k] ?? 0) + Number(v);
    const passed = Object.values(s).filter(Boolean).length;
    rows.push(`BOSS ${i + 1} ${b.name} (CR ${b.cr}) ${passed}/${Object.keys(s).length} in ${((Date.now() - t0) / 1000).toFixed(0)}s — misses: ${Object.entries(s).filter(([, v]) => !v).map(([k]) => k).join(', ') || 'none'}`);
    if (process.env.DUMP) writeFileSync(`${process.env.DUMP}/boss-${i + 1}.json`, JSON.stringify(b, null, 2));
  } catch (err) {
    rows.push(`BOSS ${i + 1} FAILED: ${err instanceof Error ? err.message : String(err)}`);
  }
  console.log(rows.at(-1));
}
console.log('\nCHECK totals');
for (const [k, v] of Object.entries(totals)) console.log(`  ${k}: ${v}/${n}`);
console.log(`SCORE ${Object.values(totals).reduce((a, b) => a + b, 0)}/${n * Object.keys(totals).length}`);
process.exit(0);
