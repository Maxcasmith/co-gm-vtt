// Integration check for the two-pass DM's engine half — `LLM_STUB=1 tsx src/actions.integration.selfcheck.ts`
// from packages/api. Pure parts first (the classifier's answer mapping, the turn detection, the repeat filter),
// then runActions on real storage under a throwaway campaign: a take empties the loot, a give moves the giver's
// own item object, a use spends the potion, an accept opens the quest, a check is a roll button. The
// throwaway campaign is deleted whether the checks pass or throw.
import assert from 'node:assert';
import type { ChatPayload, Dungeon } from 'shared';
import { deleteCampaign, getCharacter, readQuests, upsertQuests, writeCharacter } from './storage.ts';
import { classifierSchema, fromClassifier, type ClassifierScene } from './session-processor/actionClassifier.ts';
import { dropRepeats, playerTurn, runActions, type TwoPassTurn } from './actions.ts';
import { stubAdapter } from './providers/stub.ts';

const SLUG = '__selfcheck-actions__';

const scene: ClassifierScene = {
  speaker: 'Fixture Vance', place: 'Stables (Castle Black)',
  here: [
    { kind: 'container', id: 'locker', name: 'the Tack Locker', contents: ['a pair of silver horseshoes', '12 gold pieces'] },
    { kind: 'board', id: 'board:yard', name: 'the missive board' },
    { kind: 'offer', id: 'notice:alda-trout', name: 'notice by Alda Trout: LOST (5sp)' },
    { kind: 'offer', id: 'find-tam', name: 'The Missing Brother: find Tam' },
    { kind: 'person', id: 'fixture-vega', name: 'Fixture Vega', party: true },
  ],
  carries: { 'potion-of-healing': 'Potion of Healing ×2', torch: 'Torch' },
  usable: ['potion-of-healing'],
};

function pure() {
  // The answer's slots back to game commands.
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'roll', skill: 'Investigation', target: 'area' }] }).commands, [{ cmd: 'check', skill: 'Investigation', target: 'area' }]);
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'take', from: 'notice:alda-trout' }] }).commands, [{ cmd: 'accept', offer: 'notice:alda-trout' }]);
  const read = fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }] });
  assert(!read.act && /reading the missive board/.test(read.note ?? ''), 'reading the board goes to the DM, with a note');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'take', from: 'nowhere' }] }).act, false, 'an id not in the scene is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'roll', skill: 'Juggling', target: 'area' }] }).act, false, 'an unknown skill is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'other', commands: [] }).act, false);
  // Only consumables are the game's to use up — a torch put to roots or a key in a lock goes to the DM (Castle Black).
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'torch' }] }).act, false, 'using a non-consumable is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'potion-of-healing' }] }).act, true);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'grab', thing: 'wax-sealed jar' }] }).act, true, 'a loose thing needs no id');
  // Asking someone to join is only a thing while talking with them; the approach must be a real one.
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Persuasion' }] }).act, false, 'no recruit outside a conversation');
  const talking = { ...scene, talkingWith: "Miller's Daughter" };
  assert.deepStrictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Intimidation' }] }).commands, [{ cmd: 'recruit', approach: 'Intimidation' }]);
  assert.strictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Bribery' }] }).act, false);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'grab', thing: ' ' }] }).act, false, 'but it needs a thing');
  const ask = fromClassifier(scene, { intent: 'ask', commands: [] });
  assert(!ask.act && ask.question && /no roll/.test(ask.note ?? ''), 'a question goes to the DM marked as a question');
  assert(/reading the missive board/.test(fromClassifier(scene, { intent: 'other', commands: [{ cmd: 'read', target: 'board:yard' }] }).note ?? ''), 'a board read on "other" still carries the note');
  // Checks are never aimed at a board or a notice; take reaches notices (pulling one down).
  const variants = (classifierSchema(scene).properties.commands.items.oneOf as { properties: { cmd: { const: string }; target?: { enum: string[] }; from?: { enum: string[] } } }[]);
  const roll = variants.find(v => v.properties.cmd.const === 'roll')!;
  assert(!roll.properties.target!.enum.includes('board:yard') && !roll.properties.target!.enum.includes('find-tam'));
  assert(variants.find(v => v.properties.cmd.const === 'take')!.properties.from!.enum.includes('notice:alda-trout'));

  // A turn is one player's lines since the DM last spoke; several players, or a roll result, leave it to the DM.
  const at = (senderName: string, text: string): ChatPayload => ({ senderName, text, timestamp: 0 });
  assert.deepStrictEqual(playerTurn([at('Virtual DM', 'The stable.'), at('Vance', 'I search'), at('Vance', 'the back bay')])?.said, 'I search the back bay');
  assert.strictEqual(playerTurn([at('Virtual DM', 'x'), at('Vance', 'I search'), at('Vega', 'me too')]), null);
  assert.strictEqual(playerTurn([at('Virtual DM', 'x'), at('System', 'Vance rolls Investigation: 12')]), null);

  // The narration's repeats of what the game ran are dropped; an NPC's own tags stay.
  const turn: TwoPassTurn = { speaker: 'Fixture Vance', scene, commands: [{ cmd: 'take', from: 'locker' }, { cmd: 'check', skill: 'Perception', target: 'area' }], outcome: { checkRequests: [], results: [], fallback: '' } };
  const kept = dropRepeats(turn, [
    { type: 'inventory_add', player: 'Fixture Vance', items: [] },
    { type: 'item_remove', holder: 'Mira Hollows', itemName: 'Key', quantity: 1 },
    { type: 'clock', secs: 30 },
  ], [{ player: 'Fixture Vance', skill: 'Perception', type: 'check' }, { player: 'Fixture Vega', skill: 'Insight', type: 'check' }]);
  assert.deepStrictEqual(kept.effects.map(e => e.type), ['item_remove', 'clock']);
  assert.deepStrictEqual(kept.checkRequests.map(r => r.player), ['Fixture Vega']);
}

async function engine() {
  const base = {
    campaignId: SLUG, species: 'Human', background: 'Sage', class: 'Fighter', stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(), componentPouchGranted: true,
  };
  const potion = { id: 'potion-of-healing', type: 'consumable', name: 'Potion of Healing', description: '', quantity: 2, effect: 'Restores 2d4+4 HP.', actionCost: 'bonusAction', healDice: '2d4+4' };
  await writeCharacter(SLUG, 'fixture-vance', { ...base, id: 'fixture-vance', name: 'Fixture Vance', inventory: [potion, { id: 'torch', type: 'item', name: 'Torch', description: '', quantity: 1 }] } as never);
  await writeCharacter(SLUG, 'fixture-vega', { ...base, id: 'fixture-vega', name: 'Fixture Vega' } as never);
  await upsertQuests(SLUG, [{ id: 'find-tam', name: 'The Missing Brother', description: 'Find Tam.', status: 'undiscovered', log: [], addedAt: new Date().toISOString() }]);
  const dungeon = { id: 'd1', name: 'Castle Black', rooms: [], entities: [{ id: 'locker', type: 'loot', x: 0, y: 0, name: 'the Tack Locker', discovered: true, contents: ['a pair of silver horseshoes', '12 gold pieces'] }] } as unknown as Dungeon;

  const take = await runActions(SLUG, 'all', scene, [{ cmd: 'take', from: 'locker' }], stubAdapter, dungeon);
  const vance = await getCharacter(SLUG, 'fixture-vance');
  assert.strictEqual(vance?.gold, 12, 'the coins go to the purse');
  assert(vance?.inventory?.some(i => /horseshoes/i.test(i.name)), 'the rest becomes items');
  assert.deepStrictEqual(dungeon.entities[0]!.contents, [], 'the loot is empty after');
  assert.match(take.results[0]!, /into Fixture Vance's inventory/);

  const grab = await runActions(SLUG, 'all', scene, [{ cmd: 'grab', thing: 'wax-sealed jar' }], stubAdapter, dungeon);
  assert((await getCharacter(SLUG, 'fixture-vance'))?.inventory?.some(i => /jar/i.test(i.name)), 'a loose thing goes into inventory');
  assert.match(grab.results[0]!, /put wax-sealed jar into Fixture Vance's inventory/);

  await runActions(SLUG, 'all', scene, [{ cmd: 'give', item: 'potion-of-healing', to: 'fixture-vega' }], stubAdapter, dungeon);
  const vega = await getCharacter(SLUG, 'fixture-vega');
  assert.strictEqual(vega?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity, 1, 'the receiver gets one');
  assert.strictEqual((vega?.inventory?.find(i => i.id === 'potion-of-healing') as { healDice?: string } | undefined)?.healDice, '2d4+4', "it's the giver's own object, not a rebuilt one");
  assert.strictEqual((await getCharacter(SLUG, 'fixture-vance'))?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity, 1, 'the giver keeps the rest');

  await runActions(SLUG, 'all', scene, [{ cmd: 'use', item: 'potion-of-healing' }], stubAdapter, dungeon);
  assert(!(await getCharacter(SLUG, 'fixture-vance'))?.inventory?.some(i => i.id === 'potion-of-healing'), 'using the last one spends it');

  await runActions(SLUG, 'all', scene, [{ cmd: 'accept', offer: 'find-tam' }], stubAdapter, dungeon);
  assert.strictEqual((await readQuests(SLUG, ['open'])).find(q => q.id === 'find-tam')?.status, 'open', 'an accepted job opens its quest');

  const check = await runActions(SLUG, 'all', scene, [{ cmd: 'check', skill: 'Perception', target: 'area' }], stubAdapter, dungeon);
  assert.deepStrictEqual(check.checkRequests, [{ player: 'Fixture Vance', skill: 'Perception', type: 'check' }]);
  assert.strictEqual(check.fallback, 'Fixture Vance sets to it.', 'a plain line to post if the DM comes back empty');
}

pure();
engine()
  .then(() => console.log('actions.integration selfcheck: OK — answers map to commands, one-speaker turns, repeats dropped, take/grab/give/use/accept/check run on real storage.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
