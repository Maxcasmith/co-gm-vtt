import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { Arrow, POTION_TEMPLATES, characterDamageResistances, characterSenses, itemFromDesign, itemSpeedFt, type Item } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { coatWith, resolvePlayerItemUse } from '@/socketHandlers/inventory.ts';
import { expirePotions } from '@/combat/runtime/potions.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { getStateEngine } from '@/state.ts';
import { applyElevationChange } from '@/combat/runtime/movement.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { aria, bootFixture, bow, cast, check, conditionsOf, creatureAttack, fight, hold, idOf, shutdownFixture, sleep, SLUG, startRound, sword, withDice } from '@/spells/fixture.ts';

// Alchemy potions (combat/runtime/potions.ts): drinking lays the lasting parts on the drinker for the potion's duration,
// counted like a worn item's; instant ones (temp HP, a poison, a cure) happen at once; elixirs end on a Long Rest and
// replace one another.
const potion = (name: string): Item => itemFromDesign(POTION_TEMPLATES.find(t => t.name === name)!, `p-${name}`);
const ARIA = idOf('Aria');
const drink = async (name: string) => {
  await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== `p-${name}`), potion(name)] }));
  return resolvePlayerItemUse(SLUG, { characterId: ARIA, characterName: 'Aria', itemId: `p-${name}` });
};
const me = async () => (await getCharacter(SLUG, ARIA))!;
const clear = () => updateCharacter(SLUG, ARIA, c => ({ ...c, activePotions: [], conditions: [], tempHp: 0 }));

describe('Alchemy potions', () => {
  beforeAll(async () => { await bootFixture('potions'); });
  afterAll(shutdownFixture);

  check('Resistance: drunk, used up, Fire resistance for an hour, then gone on the clock', async () => {
    await clear();
    await drink('Potion of Resistance');
    const hero = await me();
    assert.strictEqual(hero.inventory!.some(i => i.id === 'p-Potion of Resistance'), false, 'used up');
    assert.ok(characterDamageResistances(hero).includes('Fire'));
    await advanceClock(SLUG, 3601);
    assert.strictEqual((await me()).activePotions?.length ?? 0, 0, 'run out');
    assert.ok(!characterDamageResistances(await me()).includes('Fire'));
  });

  check('Carrying a potion does nothing — only drinking it', async () => {
    await clear();
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []), potion('Fleetfoot Tonic')] }));
    assert.strictEqual(itemSpeedFt(await me()), 0);
    await drink('Fleetfoot Tonic');
    assert.strictEqual(itemSpeedFt(await me()), 10);
  });

  check('Elixirs: one at a time, and a Long Rest ends them', async () => {
    await clear();
    await drink('Elixir of Barkskin');
    await drink('Elixir of Vigilance');
    assert.deepStrictEqual((await me()).activePotions!.map(p => p.name), ['Elixir of Vigilance'], 'the new elixir ends the old');
    await drink('Fleetfoot Tonic');
    assert.strictEqual((await me()).activePotions!.length, 2, 'a potion stacks with an elixir');
    await expirePotions(SLUG, await getWorldTimeSecs(SLUG), [ARIA]);
    assert.deepStrictEqual((await me()).activePotions!.map(p => p.name), ['Fleetfoot Tonic'], 'the rest takes only the elixir');
  });

  check('Heroism: 10 temporary HP and a Bless die on saves; Invisibility lays Invisible and lifts it when it ends', async () => {
    await clear();
    await drink('Potion of Heroism');
    assert.strictEqual((await me()).tempHp, 10);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'rollModifier').length, 1);
    await drink('Potion of Invisibility');
    assert.ok((await me()).conditions?.some(c => c.name === 'Invisible'));
    await advanceClock(SLUG, 3601);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'rollModifier').length, 0, 'the Bless die ends with it');
    assert.ok(!(await me()).conditions?.some(c => c.name === 'Invisible'));
  });

  check('Potion of Poison: 3d6 Poison and Poisoned on a failed save; Antidote ends Poisoned', async () => {
    await clear();
    await updateCharacter(SLUG, ARIA, c => ({ ...c, currentHp: 30 }));
    await withDice(0, () => drink('Potion of Poison'));
    const hero = await me();
    assert.strictEqual(hero.currentHp, 27, 'three 1s');
    assert.ok(hero.conditions?.some(c => c.name === 'Poisoned'));
    await drink('Antidote');
    assert.ok(!(await me()).conditions?.some(c => c.name === 'Poisoned'));
  });

  check('In a fight: Resistance drunk mid-fight halves the next Fire hit', async () => {
    await clear();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await drink('Potion of Resistance');
    const before = f.aria.currentHp;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Flame', bonus: 20, damage: '10', damageType: 'Fire' })); // not a crit
    assert.strictEqual(before - f.aria.currentHp, 5);
    f.teardown();
  });

  const give = (name: string) => updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== `p-${name}`), potion(name)] }));
  const attack = (weapon: { id: string }) => withDice(0.5, async () => { // an 11: hits AC 8, and a zombie's save fails
    aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon, actionType: 'action' });
    await sleep(1500);
  });

  check('Poison on a blade: a Bonus Action and a dose; the first hit lays it (Torpor: Incapacitated), then it is spent', async () => {
    await clear();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await hold(sword);
    await give('Torpor');
    assert.strictEqual(await coatWith(SLUG, { characterId: ARIA, poisonId: 'p-Torpor', targetId: 'longsword' }), undefined);
    const coated = (await me()).inventory!.find(i => i.id === 'longsword');
    assert.strictEqual(coated?.coating?.name, 'Torpor');
    assert.ok(!(await me()).inventory!.some(i => i.id === 'p-Torpor'), 'the dose is used up');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    await attack(coated!);
    assert.ok(conditionsOf(f, 'z1').includes('Incapacitated'));
    assert.strictEqual((await me()).inventory!.find(i => i.id === 'longsword')?.coating, undefined, 'spent by the hit');
    f.teardown();
  });

  check('Poisoned arrows: three split off, fired first, and a dried coating rejoins the quiver', async () => {
    await clear();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const longbow = { ...bow, ammoSlug: 'arrow' };
    await hold(longbow);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => !i.id.startsWith('arrows')), new Arrow({ quantity: 20 })] }));
    await give('Basic Poison');
    await coatWith(SLUG, { characterId: ARIA, poisonId: 'p-Basic Poison', targetId: 'arrows' });
    const arrows = () => me().then(c => c.inventory!.filter(i => i.id.startsWith('arrows')).map(i => [i.name, i.quantity]));
    assert.deepStrictEqual(await arrows(), [['Arrow (Basic Poison)', 3], ['Arrow', 17]]);
    await attack(longbow);
    assert.deepStrictEqual(await arrows(), [['Arrow (Basic Poison)', 2], ['Arrow', 17]], 'the coated one went first');
    f.teardown();
    await expirePotions(SLUG, (await getWorldTimeSecs(SLUG)) + 61);
    assert.deepStrictEqual(await arrows(), [['Arrow', 19]], 'unused for a minute, it dries off');
  });

  check("A potion that doesn't harm can't coat anything", async () => {
    await clear();
    await give('Potion of Healing');
    assert.match(await coatWith(SLUG, { characterId: ARIA, poisonId: 'p-Potion of Healing', targetId: 'longsword' }) ?? '', /isn't a poison/);
  });

  const BEX = idOf('Bex');
  const has = async (id: string, condition: string) => !!(await getCharacter(SLUG, id))?.conditions?.some(c => c.name === condition);
  const knows = (...spells: string[]) => updateCharacter(SLUG, ARIA, c => ({ ...c, spells: [...new Set([...(c.spells ?? []), ...spells])], spellSlotsUsed: [] }));

  check('Elixir of Darkvision: a Human sees 60 ft in the dark; senses take the best range, never the sum', async () => {
    await clear();
    assert.deepStrictEqual(characterSenses(await me()), []);
    await drink('Elixir of Darkvision');
    assert.deepStrictEqual(characterSenses(await me()), [{ kind: 'darkvision', rangeFt: 60 }]);
    assert.deepStrictEqual(characterSenses({ ...(await me()), species: 'Dwarf' }), [{ kind: 'darkvision', rangeFt: 120 }], 'a Dwarf keeps 120');
  });

  check('Potion of Flying: Flying while it lasts; running out 30 ft up is a fall', async () => {
    await clear();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await drink('Potion of Flying');
    assert.ok(await has(ARIA, 'Flying'));
    await applyElevationChange(SLUG, ARIA, 30);
    const before = f.aria.currentHp;
    await advanceClock(SLUG, 3601);
    assert.ok(!(await has(ARIA, 'Flying')));
    assert.strictEqual(f.aria.elevationFt, 0, 'down');
    assert.ok(f.aria.currentHp < before, 'and hurt by the fall');
    f.teardown();
  });

  check('Fly (spell) on an ally: Flying while Aria concentrates; broken, it ends', async () => {
    await clear();
    await knows('Fly');
    const f = fight({ z1: { gx: 6, gy: 5 } }, true); startRound(f);
    await cast('Fly', [BEX]);
    assert.ok(await has(BEX, 'Flying'));
    assert.deepStrictEqual((await getCharacter(SLUG, BEX))!.activePotions!.map(p => p.name), ['Fly']);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await has(BEX, 'Flying')));
    assert.strictEqual((await getCharacter(SLUG, BEX))!.activePotions!.length, 0);
    f.teardown();
  });

  check('Darkvision (spell), cast out of a fight on an ally: 150 ft for 8 hours', async () => {
    await clear();
    await knows('Darkvision');
    await updateCharacter(SLUG, BEX, c => ({ ...c, activePotions: [] }));
    await cast('Darkvision', [BEX]);
    assert.deepStrictEqual(characterSenses((await getCharacter(SLUG, BEX))!), [{ kind: 'darkvision', rangeFt: 150 }]);
    await advanceClock(SLUG, 8 * 3600 + 1);
    assert.deepStrictEqual(characterSenses((await getCharacter(SLUG, BEX))!), []);
  });
});
