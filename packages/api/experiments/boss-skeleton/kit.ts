// PROBE — the boss-kit call (dungeon/bossKit.ts) on a local model: parts tied to real abilities, usable set pieces,
// and the right number of setbacks.   npx tsx experiments/boss-skeleton/kit.ts   (from packages/api)   REPS=3
process.env.LLM_STUB = '1';
import type { EnemyStatBlock } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { writeBossKit } = await import('@/dungeon/bossKit.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 12000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const provider = { stream: async (p: string, on: (t: string) => void) => { const x = await post(p); on(x); return x; } } as unknown as StoryProviderAdapter;
const stats = { str: 18, dex: 14, con: 16, int: 12, wis: 12, cha: 16 };
const BOSSES: [EnemyStatBlock, string][] = [
  [{ id: 'count', name: 'The Pale Count', cr: 3, hp: 85, ac: 15, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Undead', size: 'Medium', multiattack: 2,
    appearance: 'A tall imperious vampire lord in black velvet, bone-white skin, nails like polished horn.',
    attacks: [{ name: 'Withering Grasp', bonus: 5, damage: '2d6+3' }, { name: 'Claw', bonus: 5, damage: '1d8+3' }],
    actions: [{ id: 'chill', kind: 'aoe', name: 'Grave Chill', range: 60, radius: 10, damage: '3d6', recharge: 5 }] },
   'A vampire count rules the valley from his castle, taking a blood tithe.'],
  [{ id: 'wyvern', name: 'Old Scarback', cr: 7, hp: 150, ac: 16, speed: 30, stats, isBoss: true, role: 'Boss', creatureType: 'Dragon', size: 'Large', multiattack: 3,
    appearance: 'A scarred grey wyvern with a barbed tail and torn wings.',
    attacks: [{ name: 'Bite', bonus: 7, damage: '2d6+4' }, { name: 'Stinger', bonus: 7, damage: '2d6+4' }],
    actions: [{ id: 'roar', kind: 'debuff', name: 'Terrifying Roar', range: 60, durationRounds: 2, saveAbility: 'wis', saveDC: 15, recharge: 5 }] },
   'A wyvern has nested in the old quarry and takes cattle and shepherds.'],
];
for (let rep = 0; rep < Number(process.env.REPS ?? 3); rep++) for (const [boss, story] of BOSSES) {
  const { boss: k, clues } = await writeBossKit(boss, story, provider, () => {}, ['Gatehouse', 'Chapel', 'Crypt', 'Kitchens', 'Quarry Floor']);
  console.log(`rep ${rep} ${boss.name}: plan=${k.bodyPlan} parts=${(k.parts ?? []).map(p => `${p.name}/${p.kind}[${(p.holds ?? []).join(',')}]`).join(' ')}`);
  for (const a of k.battlefieldActions ?? []) console.log(`   BA ${a.name}: ${a.shape} ${a.sizeFt}ft ${a.damage} ${a.damageType} ${a.save} DC${a.dc}${a.condition ? ' ' + a.condition : ''}${a.moveFt ? ' move' + a.moveFt : ''} — "${a.telegraph}"`);
  for (const s of k.setbacks ?? []) console.log(`   SB ${s.effect.kind}: "${s.line}"`);
  console.log(`   WEAK ${JSON.stringify(k.weakness)} vuln=${k.damageVulnerabilities ?? []}`);
  for (const c of clues) console.log(`   CLUE [${c.room} DC${c.hideDC}] ${c.text}`);
  if (k.loot) console.log(`   LOOT ${k.loot.name} (${k.loot.base} ${k.loot.damage} ${k.loot.damageType} ${k.loot.properties.join(",")}) — ${k.loot.extras.join(" / ")} — "${k.loot.found}"`); else console.log("   LOOT none");
}
process.exit(0);
