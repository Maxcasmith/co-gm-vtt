// PROBE — does the stat-block writer (dungeon/creatureResolve.ts) give a BOSS concept Multiattack and a Recharge
// action, and keep roles on the rest? Local model only.  npx tsx experiments/boss-skeleton/resolve.ts  (from packages/api)
// Writes new templates into storage/creature-catalogue.json — back it up first and restore after.
process.env.LLM_STUB = '1';
import type { CreatureConcept } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
await import('@/session-processor/imagePrompts.ts'); // app import order — creatureResolve first hits a pre-existing cycle
const { resolveCreatures } = await import('@/dungeon/creatureResolve.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: Number(process.env.MAX_TOKENS ?? 8000), reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  const j = (await r.json()) as { choices: { finish_reason?: string; message?: { content?: string } }[] };
  if (j.choices[0]?.finish_reason !== 'stop') console.log(`   [finish_reason=${j.choices[0]?.finish_reason}, ${j.choices[0]?.message?.content?.length ?? 0} chars]`);
  return j.choices[0]?.message?.content ?? '';
};
const provider = { complete: post, stream: async (p: string, on: (t: string) => void) => { const x = await post(p); on(x); return x; } } as unknown as StoryProviderAdapter;

const concepts: CreatureConcept[] = [
  { id: 'count', name: 'The Pale Count', creatureType: 'Undead', size: 'Medium', targetCr: 3, isBoss: true, role: 'Boss', appearance: 'A tall imperious vampire lord in black velvet, bone-white skin, nails like polished horn.' },
  { id: 'archer', name: 'Bone Archer', creatureType: 'Undead', size: 'Medium', targetCr: 0.5, role: 'Ranged', appearance: 'A skeleton in rotted leathers with a yew bow.' },
  { id: 'hound', name: 'Grave Hound', creatureType: 'Undead', size: 'Medium', targetCr: 0.5, role: 'Cavalry', appearance: 'A gaunt black hound with burning eyes.' },
];
for (let rep = 0; rep < Number(process.env.REPS ?? 3); rep++) {
  const blocks = await resolveCreatures(concepts, 'fantasy', 'a party of 3 level 3 player characters', provider);
  for (const b of blocks) console.log(`rep ${rep} ${b.name}: role=${b.role} boss=${!!b.isBoss} cr=${b.cr} hp=${b.hp} ac=${b.ac} multi=${b.multiattack ?? '-'} attacks=${b.attacks.map(a => `${a.name}(${a.bonus},${a.damage},${a.range ?? "melee"})`).join(' ')} actions=${JSON.stringify((b.actions ?? []).map(a => ({ k: a.kind, n: a.name, r: 'recharge' in a ? a.recharge : undefined, d: 'damage' in a ? a.damage : undefined })))}`);
  const boss = blocks[0]!;
  console.log(`   plan=${boss.bodyPlan} parts=${JSON.stringify(boss.parts)}`);
  for (const a of boss.battlefieldActions ?? []) console.log(`   BA ${a.name}: ${a.shape} ${a.sizeFt}ft ${a.damage} ${a.damageType} ${a.save} DC${a.dc}${a.condition ? ' ' + a.condition : ''}${a.moveFt ? ' move' + a.moveFt : ''} — "${a.telegraph}"`);
}
process.exit(0);
