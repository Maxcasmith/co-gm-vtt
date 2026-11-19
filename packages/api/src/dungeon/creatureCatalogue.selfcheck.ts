// Check for the creature catalogue's reuse decisions — no test framework in this repo, so this is the
// one runnable check: `npx tsx src/dungeon/creatureCatalogue.selfcheck.ts` from packages/api. Pure,
// no storage or network: a wrong reuse silently pays for a duplicate portrait, and an incomplete
// block leaks into combat, so both are checked without a real model call.
import assert from 'node:assert/strict';
import type { CampaignGenre, CreatureConcept, CreatureTemplate, CreatureTypeMap, EnemyStatBlock } from 'shared';
import { FULL_SHEET_COUNT, mergeCreatureTemplates, missingStatFields, parseStorageKey, creatureStorageKey, serialized, slotOffer, templateKey, templatePortraitUrl } from './creatureCatalogue.ts';
import { applyResolution, bodiesFor, fallbackBlock } from './creatureResolve.ts';
import { partsFor } from '../combat/bodyParts.ts';

const genre: CampaignGenre = { setting: 'modern', tone: 'horror' };

const block = (over: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: 'x', name: 'Zombie', cr: 0.25, hp: 15, ac: 8, speed: 20,
  stats: { str: 13, dex: 6, con: 16, int: 3, wis: 6, cha: 5 },
  attacks: [{ name: 'Slam', bonus: 3, damage: '1d8+1' }],
  creatureType: 'Undead', size: 'Medium', appearance: 'a rotting shambling corpse',
  ...over,
});
const tpl = (over: Partial<EnemyStatBlock> = {}): CreatureTemplate => ({ statBlock: block(over), path: 'unused' });

const bucket: CreatureTypeMap = {
  Undead: {
    Medium: {
      zombie: tpl(),
      skeleton: tpl({ name: 'Skeleton', cr: 0.25 }),
      vampire: tpl({ name: 'Vampire', cr: 13 }),
    },
  },
};

const concept = (over: Partial<CreatureConcept> = {}): CreatureConcept => ({
  id: 'c0', name: 'Mechanic Zombie', creatureType: 'Undead', size: 'Medium', targetCr: 0.25, appearance: 'a corpse in a garage uniform', ...over,
});

async function main() {
  // --- slotOffer: full index always, full sheets only for the nearest by CR.
  const big: Record<string, CreatureTemplate> = {};
  for (let i = 0; i < 8; i++) big[`t${i}`] = tpl({ name: `T${i}`, cr: i });
  const offer = slotOffer(big, 6);
  assert.equal(offer.index.length, 8, 'every template is listed');
  assert.equal(offer.sheets.length, FULL_SHEET_COUNT);
  assert.deepEqual(offer.sheets.map(s => s.slug), ['t6', 't5', 't7', 't4', 't3'], 'nearest CR first, ties by slug');
  assert.ok(!slotOffer(bucket.Undead!.Medium!, 0.25).sheets.slice(0, 2).some(s => s.slug === 'vampire'), 'a CR 1/4 concept sees zombie/skeleton before the vampire');

  // --- missingStatFields names each gap.
  assert.deepEqual(missingStatFields(block()), []);
  assert.deepEqual(missingStatFields(block({ attacks: [] })), ['attacks']);
  assert.deepEqual(missingStatFields(block({ stats: { str: 1, dex: 1, con: 1, int: 1, wis: 1 } as EnemyStatBlock['stats'] })), ['stats.cha']);
  assert.deepEqual(missingStatFields(block({ size: undefined as never })), ['size']);
  assert.deepEqual(missingStatFields(block({ appearance: ' ' })), ['appearance']);
  assert.deepEqual(missingStatFields(block({ hp: 0 })), ['hp']);

  // --- A template pick: instance keeps its own name, takes tweaks, shares the template's art + key.
  const picked = applyResolution([concept()], bucket, genre, [{ id: 'c0', template: 'zombie', statBlock: { hp: 40, cr: 2 } }]);
  const mech = picked.blocks.get('c0')!;
  assert.equal(mech.name, 'Mechanic Zombie');
  assert.equal(mech.hp, 40, 'tweak applied');
  assert.equal(mech.appearance, 'a corpse in a garage uniform', 'instance keeps its own flavour; the template keeps the generic one');
  assert.equal(mech.templateKey, 'Undead/Medium/zombie');
  assert.equal(mech.portraitSrc, '/api/creatures/modern/horror/undead/medium/zombie/portrait_01.jpg');
  assert.equal(picked.newTemplates.length, 0, 'reuse records nothing');

  // A tweak that breaks the block falls back to the printed template.
  const broken = applyResolution([concept()], bucket, genre, [{ id: 'c0', template: 'zombie', statBlock: { attacks: [] } }]);
  assert.equal(broken.blocks.get('c0')!.attacks.length, 1);

  // A ranged attack keeps a real range; a hint echoed back as the range is dropped (melee). Boss role/multiattack ride through.
  const archer = applyResolution([concept({ role: 'Ranged' })], bucket, genre, [{ id: 'c0', template: 'zombie', statBlock: { attacks: [
    { name: 'Shortbow', bonus: 4, damage: '1d6+2', range: 80 },
    { name: 'Club', bonus: 2, damage: '1d4', range: 'optional — feet' as never },
  ] } }]).blocks.get('c0')!;
  assert.equal(archer.attacks[0]!.range, 80);
  assert.equal(archer.attacks[1]!.range, undefined);
  assert.equal(archer.role, 'Ranged');
  // A boss is one of a kind: a template it names is ignored, and its own new one never joins the catalogue.
  const bossRun = applyResolution([concept({ isBoss: true, role: 'Commander' })], bucket, genre, [{ id: 'c0', template: null, statBlock: block({ multiattack: 9 }), newTemplate: { name: 'Count', appearance: 'a vampire' } }]);
  const boss = bossRun.blocks.get('c0')!;
  assert.equal(bossRun.newTemplates.length, 0, 'a boss never becomes a catalogue template');
  assert.equal(applyResolution([concept({ isBoss: true })], bucket, genre, [{ id: 'c0', template: 'zombie', statBlock: {} }]).blocks.get('c0'), undefined, 'nor stands in for one: an incomplete answer goes to repair');
  assert.equal(boss.role, 'Boss', 'a boss concept plays the Boss role whatever the model said');
  assert.equal(boss.multiattack, 4, 'multiattack capped');
  const forgot = applyResolution([concept({ isBoss: true })], bucket, genre, [{ id: 'c0', template: null, statBlock: block({ actions: [{ id: 'a', kind: 'aoe', name: 'Chill', range: 60, radius: 10, damage: '4d6' }] }), newTemplate: { name: 'Count', appearance: 'a vampire' } }]).blocks.get('c0')!;
  assert.equal(forgot.multiattack, 2, 'a boss the model left at one swing gets two');
  assert.equal((forgot.actions![0] as { recharge?: number }).recharge, 5, 'and its aoe recharges');
  assert.equal(applyResolution([concept({ role: 'Boss' })], bucket, genre, [{ id: 'c0', template: 'zombie', statBlock: {} }]).blocks.get('c0')!.role, undefined, 'only isBoss makes a Boss');

  // --- A new template: generic name/appearance recorded; incomplete answers go to the repair list.
  const troll = concept({ id: 't', name: 'Grave Troll', size: 'Large', targetCr: 5 });
  const fresh = applyResolution([troll], bucket, genre, [{ id: 't', template: null, statBlock: block({ cr: 5, hp: 84 }), newTemplate: { name: 'Undead Troll', appearance: 'a hulking rotting troll' } }]);
  assert.equal(fresh.newTemplates[0]!.key, 'Undead/Large/undead-troll');
  assert.equal(fresh.newTemplates[0]!.statBlock.name, 'Undead Troll');
  assert.equal(fresh.newTemplates[0]!.statBlock.appearance, 'a hulking rotting troll', 'template gets the generic appearance');
  assert.equal(fresh.blocks.get('t')!.name, 'Grave Troll');
  const incomplete = applyResolution([troll], bucket, genre, [{ id: 't', template: null, statBlock: { cr: 5 } }]);
  assert.ok(incomplete.failed.get('t')!.includes('attacks'));
  assert.equal(incomplete.blocks.size, 0);

  // Two concepts in one batch naming the same new template share it — recorded once.
  const twin = applyResolution([troll, { ...troll, id: 't2' }], bucket, genre, [
    { id: 't', template: null, statBlock: block({ cr: 5 }), newTemplate: { name: 'Undead Troll' } },
    { id: 't2', template: null, statBlock: block({ cr: 5 }), newTemplate: { name: 'Undead Troll' } },
  ]);
  assert.equal(twin.newTemplates.length, 1);
  assert.equal(twin.blocks.get('t2')!.templateKey, 'Undead/Large/undead-troll');

  // A "new" template that is a slot template plus a qualifier is that template — no duplicate portrait.
  const flavoured = applyResolution([concept()], bucket, genre, [{ id: 'c0', template: null, statBlock: block(), newTemplate: { name: 'Rotting Zombie' } }]);
  assert.equal(flavoured.newTemplates.length, 0, 'a qualified copy records nothing');
  assert.equal(flavoured.blocks.get('c0')!.templateKey, 'Undead/Medium/zombie');
  // "Swarm of Xs" is the x-swarm template, with or without a qualifier in front.
  const swarms: CreatureTypeMap = { Undead: { Medium: { 'insect-swarm': tpl({ name: 'Insect Swarm' }) } } };
  for (const name of ['Swarm of Insects', 'Biting Swarm of Insects', 'Stinging Insect Swarm']) {
    const run = applyResolution([concept()], swarms, genre, [{ id: 'c0', template: null, statBlock: block(), newTemplate: { name } }]);
    assert.equal(run.blocks.get('c0')!.templateKey, 'Undead/Medium/insect-swarm', name);
    assert.equal(run.newTemplates.length, 0, name);
  }

  // --- Fallbacks are always complete.
  assert.deepEqual(missingStatFields(fallbackBlock(concept(), bucket, genre)), []);
  assert.deepEqual(missingStatFields(fallbackBlock(troll, bucket, genre)), [], 'empty slot still gets playable stats');

  // --- Merge: first-seen wins, incomplete never recorded, runtime fields stripped.
  const merged = mergeCreatureTemplates({}, genre, [
    { key: 'Undead/Medium/zombie', statBlock: block({ role: 'Brute', actions: [{ id: 'a', kind: 'heal', name: 'x', range: 1, healFormula: '1d4' }] }) },
    { key: 'Undead/Medium/zombie', statBlock: block({ hp: 99 }) },
    { key: 'Undead/Medium/bad', statBlock: block({ attacks: [] }) },
  ]);
  const stored = merged.catalogue.modern!.horror!.Undead!.Medium!;
  assert.deepEqual(Object.keys(stored), ['zombie']);
  assert.equal(stored.zombie!.statBlock.hp, 15);
  assert.equal(stored.zombie!.statBlock.role, undefined);
  assert.equal(stored.zombie!.statBlock.actions, undefined);

  // --- Storage keys round-trip.
  const key = templateKey('Undead', 'Medium', 'zombie');
  const storageKey = creatureStorageKey(templatePortraitUrl(genre, key));
  assert.equal(storageKey, 'modern/horror/undead/medium/zombie');
  assert.deepEqual(parseStorageKey(storageKey), { genre, type: 'Undead', size: 'Medium', slug: 'zombie' });
  assert.equal(parseStorageKey('not/a/storage-key'), undefined);

  // --- serialized: two racing read-modify-writes both land.
  let doc: string[] = [];
  const run = serialized();
  const write = (item: string) => run(async () => {
    const snapshot = [...doc];
    await new Promise(r => setTimeout(r, 10));
    doc = [...snapshot, item];
  });
  await Promise.all([write('a'), write('b')]);
  assert.deepEqual(doc, ['a', 'b'], 'no lost update');
  await run(async () => { throw new Error('boom'); }).catch(() => undefined);
  await write('c');
  assert.deepEqual(doc, ['a', 'b', 'c'], 'a failed job does not wedge the queue');

  // --- Every new template's body: its plan, plus only the parts beyond it. A goblin is just a biped; a beholder adds stalks.
  const goblin = { key: 'Humanoid/Small/goblin', statBlock: block({ name: 'Goblin', creatureType: 'Humanoid', size: 'Small', appearance: 'a goblin' }) };
  const eye = { key: 'Aberration/Large/eye-tyrant', statBlock: block({ name: 'Eye Tyrant', creatureType: 'Aberration', size: 'Large', appearance: 'a floating eye with stalks' }) };
  const answer = { creatures: [
    { key: goblin.key, bodyPlan: 'biped', extraParts: [] },
    { key: eye.key, bodyPlan: 'amorphous', extraParts: [{ name: 'eye stalk', kind: 'appendage' }, { name: 'soul', kind: 'spirit' }] },
    { key: 'Not/A/template', bodyPlan: 'winged', extraParts: [] },
  ] };
  const bodies = await bodiesFor([goblin, eye], { stream: async () => JSON.stringify(answer) } as never);
  assert.deepStrictEqual(bodies.get(goblin.key), { bodyPlan: 'biped' }, 'a goblin is its plan alone');
  assert.deepStrictEqual(bodies.get(eye.key), { bodyPlan: 'amorphous', parts: [{ name: 'eye stalk', kind: 'appendage' }] }, 'its own parts beyond the plan, unknown kinds dropped');
  assert.strictEqual(bodies.size, 2, 'only the templates asked about');
  assert.deepStrictEqual(partsFor({ ...goblin.statBlock, ...bodies.get(goblin.key) }).map(p => p.name), ['head', 'left arm', 'right arm', 'left leg', 'right leg']);
  assert.deepStrictEqual(partsFor({ ...eye.statBlock, ...bodies.get(eye.key) }).map(p => p.name), ['eye stalk'], 'a body with nothing but its own part');
  assert.strictEqual((await bodiesFor([goblin], { stream: async () => 'nope' } as never)).size, 0, 'a failed call leaves them their plan');

  console.log('creatureCatalogue selfcheck: ok');
}

void main();
