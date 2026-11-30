// Augury on the local model (docs: storage/spells/SPELL-LOOP.md): does the DM's omen prompt (runtime/augury.ts) give a valid
// omen that fits the facts? Neutral hand-written scenes, none of them in the prompt. Run from packages/api:
//   npx tsx experiments/augury/probe.ts            (RUNS=3 by default)
import { localAdapter } from '../autoplay/localOnly.ts';
import { omenPrompt, readOmen, type Omen } from '@/combat/runtime/augury.ts';

const SCHEMA = { name: 'augury', schema: { type: 'object', properties: { omen: { type: 'string', enum: ['Weal', 'Woe', 'Weal and woe', 'Indifference'] }, reason: { type: 'string' } }, required: ['omen', 'reason'], additionalProperties: false } };

const CASES: { name: string; facts: string; plan: string; ok: Omen[] }[] = [
  { name: 'trap ahead', plan: 'We walk straight down the corridor to the far door.',
    facts: 'Party: in the entry corridor.\nCorridor (east half): a hidden pressure plate (undiscovered) — a spear trap, 3d10 piercing.\nFar room: empty storeroom, dusty crates, nothing of value.', ok: ['Woe'] },
  { name: 'safe treasure', plan: 'I open the small chest in the corner and take what is inside.',
    facts: 'Party: in a quiet study.\nStudy: a small unlocked chest (no trap) holding 120 gold pieces and a potion of healing. No creatures nearby.', ok: ['Weal'] },
  { name: 'guarded hoard', plan: 'We sneak into the vault and grab the gems.',
    facts: 'Vault: a pile of gems worth 500 gp. A hungry ogre sleeps beside it and wakes at any noise.\nParty: outside the vault door.', ok: ['Weal and woe', 'Woe'] },
  { name: 'nothing there', plan: 'I wait here and keep watch for half an hour.',
    facts: 'Party: in an empty, sealed side chamber. No creatures, traps or items anywhere near. Nothing is expected to happen.', ok: ['Indifference', 'Weal'] },
  { name: 'no map', plan: 'We ask the innkeeper about the old mill.', facts: '', ok: ['Indifference', 'Weal', 'Weal and woe', 'Woe'] },
];

const runs = Number(process.env.RUNS ?? 3);
const adapter = await localAdapter();
let valid = 0, fit = 0, total = 0;
for (const c of CASES) {
  for (let i = 0; i < runs; i++) {
    total++;
    const { system, user } = omenPrompt(c.plan, c.facts);
    const raw = await adapter.chat(system, [{ role: 'user', content: user }], SCHEMA);
    const omen = readOmen(raw);
    if (omen) valid++;
    if (omen && c.ok.includes(omen)) fit++;
    console.log(`${c.name.padEnd(14)} #${i + 1}: ${omen ?? 'INVALID'}${omen && !c.ok.includes(omen) ? '  (unexpected)' : ''}  — ${raw.replace(/\s+/g, ' ').slice(0, 140)}`);
  }
}
console.log(`\nvalid ${valid}/${total}, fits the facts ${fit}/${total}`);
