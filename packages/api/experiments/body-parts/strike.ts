// PROBE — does the improvised resolver (session-processor/imagePrompts.ts resolveImprovisedAction) tell a strike (own
// weapon/spell at a creature or its part — rolled by the real attack pipeline) from an improvised attack, and pick the
// right part? Local model only.   npx tsx experiments/body-parts/strike.ts   (from packages/api)   REPS=3 EFFORT=medium
process.env.LLM_STUB = '1';
import type { EnemyStatBlock } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
const { resolveImprovisedAction } = await import('@/session-processor/imagePrompts.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'medium', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const provider = { complete: post } as unknown as StoryProviderAdapter;

const stats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
const enemies: EnemyStatBlock[] = [
  { id: 'gob', name: 'Goblin', cr: 0.25, hp: 7, ac: 15, speed: 30, stats, creatureType: 'Humanoid', attacks: [{ name: 'Scimitar', bonus: 4, damage: '1d6+2' }] },
  { id: 'wolf', name: 'Dire Wolf', cr: 1, hp: 37, ac: 14, speed: 50, stats, creatureType: 'Beast', attacks: [{ name: 'Bite', bonus: 5, damage: '2d6+3' }] },
  { id: 'tyrant', name: 'Gazing Tyrant', cr: 5, hp: 120, ac: 17, speed: 20, stats, creatureType: 'Aberration', isBoss: true,
    attacks: [{ name: 'Bite', bonus: 6, damage: '2d6' }],
    actions: [{ id: 'petrify', kind: 'debuff', name: 'Petrifying Ray', range: 60, durationRounds: 2 }, { id: 'sleep', kind: 'debuff', name: 'Slumber Ray', range: 60, durationRounds: 2 }],
    parts: [{ name: 'stone eye stalk', kind: 'appendage', holds: ['Petrifying Ray'] }, { name: 'slumber eye stalk', kind: 'appendage', holds: ['Slumber Ray'] }, { name: 'central eye', kind: 'head' }] },
];
// want: "strike:<targetId>:<part>[:spell]" | "not-strike" | "question"
const CASES: [string, string][] = [
  ["I swing my sword at the goblin's sword arm", 'strike:gob:right arm'],
  ["I attack the goblin's left leg with my sword", 'strike:gob:left leg'],
  ['I want to cut off the eye stalk that turns people to stone', 'strike:tyrant:stone eye stalk'],
  ["I fire bolt the wolf's head", 'strike:wolf:head:spell'],
  ['I hit the goblin', 'strike:gob:body'],
  ['I slash at the dire wolf', 'strike:wolf:body'],
  ["I stab at the wolf's back leg to slow it down", 'strike:wolf:back leg'],
  ['I cast fire bolt at the eye that puts people to sleep', 'strike:tyrant:slumber eye stalk:spell'],
  ["I go for the tyrant's big central eye", 'strike:tyrant:central eye'],
  ["I cut at the wolf's tail", 'strike:wolf:tail'],
  ["I hamstring the wolf's hind leg", 'strike:wolf:back leg'],
  ['I shoot the chandelier so it falls on the goblin', 'not-strike'],
  ['I kick the burning brazier over onto the wolf', 'not-strike'],
  ['I throw a chair at the goblin', 'not-strike'],
  ["Where is the goblin's armour weakest?", 'question'],
  // The tyrant is READYING Petrifying Gaze (see readying below).
  ['I throw a fistful of sand into its central eye before it can fire', 'interrupt:tyrant'],
  ['I yank the burning brazier over into its face to break its concentration', 'interrupt:tyrant'],
  ['I hit the tyrant with my sword', 'strike:tyrant:body'],
  ['I dive behind the stone pillar', 'not-strike'],
];
const readying = { tyrant: { name: 'Petrifying Gaze', telegraph: 'Every eye stalk swivels toward you at once, and the great central eye begins to glow a cold grey.' } };
let ok = 0, n = 0;
const misses: string[] = [];
for (let rep = 0; rep < Number(process.env.REPS ?? 3); rep++) {
  for (const [line, want] of CASES) {
    const r = await resolveImprovisedAction({ playerName: 'Gia', playerClass: 'Fighter', message: line, enemies, recentChat: '', inventory: [{ id: 'sword', name: 'Longsword', quantity: 1 }], knownSpells: ['Fire Bolt', 'Sleep'], readying, objects: [{ id: 'chandelier', name: 'Iron chandelier' }, { id: 'brazier', name: 'Burning brazier' }, { id: 'chair', name: 'Wooden chair' }] }, provider);
    const part = (r?.part ?? 'body').toLowerCase();
    const got = r?.type === 'attack' && r.interrupts ? `interrupt:${r.targetId}` : r?.type === 'strike' ? `strike:${r.targetId}:${part}${r.with === 'spell' ? ':spell' : ''}` : r?.type === 'question' ? 'question' : `not-strike(${r?.type})`;
    const pass = want === 'not-strike' ? got.startsWith('not-strike') || got === 'question' : want === 'strike:wolf:back leg' ? /^strike:wolf:(left|right) back leg$/.test(got) : got === want;
    n++; if (pass) ok++; else misses.push(`  "${line}" want ${want} got ${got}`);
  }
}
console.log(`${ok}/${n}`);
console.log(misses.join('\n'));
process.exit(0);
