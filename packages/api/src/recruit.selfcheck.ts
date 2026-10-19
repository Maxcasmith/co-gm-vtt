// Check for the recruiting rules — `LLM_STUB=1 tsx src/recruit.selfcheck.ts` from packages/api. The DC sum: the freed
// miller's daughter is a sure thing for a kind word (DC at or below zero), a lie or a threat still easy; a Grave
// Sentinel bound to the Count is never talked into anything; coin moves the greedy; the DC has no floor; asking again
// costs. Then on real storage under a throwaway campaign (deleted either way): where a temperament comes from (its
// file, a dungeon stat block, one guess saved), and an ask that needs a roll — the button, a miss, then a join.
import assert from 'node:assert';
import type { Dungeon, EnemyStatBlock, Temperament } from 'shared';
import { parleyVerdict } from './combat/parley.ts';
import type { StoryProviderAdapter } from './providers/index.ts';
import { allyWaits, attemptRecruit, awaitingRecruitRoll, dropRecruitRoll, npcTemperament, recruitDc, resolveRecruitRoll, type RecruitContext } from './recruit.ts';
import { deleteCampaign, loadPartyAllies, readNpcTemperament, writeCharacter, writeNpcTemperament } from './storage.ts';

const daughter: Temperament = { bargaining: 0.9, bravery: 0.2, faith: 0, greed: 0.1, pride: 0.1, suspicion: 0.3 };
const sentinel: Temperament = { bargaining: 0, bravery: 1, faith: 1, greed: 0, pride: 0.3, suspicion: 0.5 };
const sellsword: Temperament = { bargaining: 0.8, bravery: 0.6, faith: 0.1, greed: 0.9, pride: 0.4, suspicion: 0.5 };
const freed: RecruitContext = { approach: 'Persuasion', levers: ['safety'], quality: 1, circumstances: [], cr: 0, partySide: true, inDanger: true, rescued: true, relationship: 60, attempts: 0 };

const kind = recruitDc(daughter, freed);
assert(kind.dc <= 0, `a kind word to the freed daughter is a sure thing (DC ${kind.dc}: ${JSON.stringify(kind.terms)})`);
assert.strictEqual(parleyVerdict(kind.dc, kind.reasonable, { min: 1, max: 21 }), 'yield');
const threat = recruitDc(daughter, { ...freed, approach: 'Intimidation', levers: ['threat'], quality: 0 });
assert(threat.dc > kind.dc && threat.dc <= 8, `scaring her works, but less surely (DC ${threat.dc})`);
const lie = recruitDc(daughter, { ...freed, approach: 'Deception', levers: ['lie'], quality: 0 });
assert(lie.dc <= 8, `she believes easily (DC ${lie.dc})`);

const bound = recruitDc(sentinel, { ...freed, partySide: false, rescued: false, inDanger: false, quality: 3 });
assert.strictEqual(bound.reasonable, false);
assert.strictEqual(parleyVerdict(bound.dc, bound.reasonable, { min: 1, max: 30 }), 'refuse', 'a bound thrall never joins');

const stranger: RecruitContext = { ...freed, partySide: false, rescued: false, inDanger: false, levers: [], quality: 0, relationship: 50, cr: 2 };
assert(recruitDc(sellsword, { ...stranger, levers: ['wealth'] }).dc < recruitDc(sellsword, stranger).dc - 4, 'coin moves the greedy');
assert.strictEqual(recruitDc(sellsword, { ...stranger, attempts: 2 }).dc, recruitDc(sellsword, stranger).dc + 4, 'each ask again costs 2');
const owed = recruitDc(sellsword, { ...stranger, circumstances: [{ label: 'owes the speaker a life debt', value: -9 }] });
assert.strictEqual(owed.dc, recruitDc(sellsword, stranger).dc - 5, 'a circumstance is capped at ±5');
assert(recruitDc(daughter, { ...freed, quality: 3, circumstances: [{ label: 'begged to be taken home', value: -5 }] }).dc < 0, 'no floor');

const SLUG = '__selfcheck-recruit__';

async function engine() {
  let calls = 0;
  // A fake model: the temperament guess, the read of an attempt, and a joining NPC's stat block.
  const provider = { complete: async (prompt: string) => {
    calls++;
    if (prompt.includes('Rate this')) return JSON.stringify(sellsword);
    if (prompt.includes('Read the attempt')) return '{"levers": [], "quality": 0, "circumstances": []}';
    return '{"name": "Tam", "cr": 0.25, "hp": 9, "ac": 12, "speed": 30, "role": "Infantry", "stats": {"str": 12, "dex": 11, "con": 12, "int": 10, "wis": 10, "cha": 10}, "attacks": [{"name": "Cudgel", "bonus": 3, "damage": "1d6+1"}]}';
  } } as unknown as StoryProviderAdapter;

  // Where a temperament comes from: its file first; else a dungeon creature's own, copied in; else one guess, saved.
  await writeNpcTemperament(SLUG, 'mira', daughter);
  assert.deepStrictEqual(await npcTemperament(SLUG, 'Mira', provider), daughter);
  await npcTemperament(SLUG, 'Grave Sentinel', provider, { temperament: sentinel } as EnemyStatBlock);
  assert.deepStrictEqual(await readNpcTemperament(SLUG, 'grave-sentinel'), sentinel, 'a stat block\'s temperament is copied in');
  assert.strictEqual(calls, 0, 'neither asks the model');
  await npcTemperament(SLUG, 'Tam', provider);
  await npcTemperament(SLUG, 'Tam', provider);
  assert.strictEqual(calls, 1, 'a guess is made once, then read from its file');

  // Tam, a sellsword in town, is asked plainly: a real DC (13-ish), so the speaker gets the Persuasion button.
  await writeCharacter(SLUG, 'vance', { id: 'vance', name: 'Vance', campaignId: SLUG, inventory: [], background: 'Sage', skillProficiencies: [], proficiencyBonus: 2, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } as never);
  const ask = await attemptRecruit(SLUG, 'Vance', 'Tam', 'Persuasion', 'Vance: Come with us, Tam.', provider);
  assert.deepStrictEqual(ask.checkRequests, [{ player: 'Vance', skill: 'Persuasion', type: 'check' }]);
  assert.strictEqual(await resolveRecruitRoll(SLUG, 'Vance', 'Athletics', 20, provider), null, 'a different roll settles nothing');
  assert(awaitingRecruitRoll(SLUG, ['Vance']), 'the world waits on the button');
  assert(/refuses/.test((await resolveRecruitRoll(SLUG, 'Vance', 'Persuasion', 2, provider)) ?? ''), 'a miss is a refusal');
  assert(!awaitingRecruitRoll(SLUG, ['Vance']), 'settled: the world moves again');
  assert.strictEqual(await resolveRecruitRoll(SLUG, 'Vance', 'Persuasion', 20, provider), null, 'the roll was spent');
  await attemptRecruit(SLUG, 'Vance', 'Tam', 'Persuasion', 'Vance: Tam?', provider);
  dropRecruitRoll(SLUG, 'Vance');
  assert.strictEqual(await resolveRecruitRoll(SLUG, 'Vance', 'Persuasion', 25, provider), null, 'talked on instead of rolling: the button is stale');
  await attemptRecruit(SLUG, 'Vance', 'Tam', 'Persuasion', 'Vance: Please, Tam.', provider);
  assert(/joins the party/.test((await resolveRecruitRoll(SLUG, 'Vance', 'Persuasion', 25, provider)) ?? ''));
  const tam = (await loadPartyAllies(SLUG)).find(a => a.name === 'Tam');
  assert.strictEqual(tam?.ownerId, 'vance');
  assert.deepStrictEqual(tam?.temperament, sellsword, 'an ally carries its temperament');

  // Told to wait: back on the map beside Vance, on floor, off the roster (out of the party's fights); asked along again, no roll.
  const cells = [[0, 0, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 0, 0, 0]];
  const dungeon = { id: 'selfcheck-crypt', name: 'Crypt', cells, rooms: [], entities: [], positions: { Vance: { gx: 1, gy: 1 } } } as unknown as Dungeon;
  assert.strictEqual(await allyWaits(SLUG, dungeon, tam!.id, { gx: 1, gy: 1 }), 'Tam');
  const waiting = dungeon.entities.find(e => e.id === tam!.id)!;
  assert.deepStrictEqual([waiting.x, waiting.y], [1, 2], 'the open floor cell beside him, not a wall');
  assert(!(await loadPartyAllies(SLUG)).some(a => a.name === 'Tam'), 'off the roster while waiting');
  const back = await attemptRecruit(SLUG, 'Vance', 'Tam', 'Persuasion', 'Vance: Come on, Tam.', provider, dungeon);
  assert.deepStrictEqual(back.checkRequests, [], 'asked along again: no roll');
  assert((await loadPartyAllies(SLUG)).some(a => a.name === 'Tam') && !dungeon.entities.some(e => e.id === tam!.id), 'back on the roster, off the map');
}

void engine()
  .then(() => console.log(`recruit selfcheck: OK — daughter DC ${kind.dc} (kind) / ${threat.dc} (threat) / ${lie.dc} (lie), the bound refuse, coin and asking again count; temperaments come from file, stat block or one guess; a roll settles the ask; an ally told to wait leaves the roster for the map and comes back unrolled.`))
  .finally(() => deleteCampaign(SLUG));
