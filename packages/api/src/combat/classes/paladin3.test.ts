// Paladin level 3 — Channel Divinity (2 uses, Divine Sense), Oath of Devotion Spells, and Sacred Weapon (+Cha to the held
// Melee weapon's attacks, Radiant hits, light), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/paladin3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, Spell } from 'shared';
import { ABILITY_DEFS, FEATURE_SPELLS, applyResourceRestRegain, levelGains, ownsAbility, resourceMax } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { sacredWeaponLine } from '@/combat/stateEngine/hooks/SacredWeaponHook.ts';
import { SLUG, aria, bootFixture, bow, chats, check, dealtTypes, dungeon, fight, hasHookOf, idOf, plainSwing, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const DEVOTION = 'Oath of Devotion';
const blocked: string[] = [];
const asPaladin = (level: number, subclass: string = DEVOTION, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Paladin', level, classes: [{ class: 'Paladin', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { ...c.stats, str: 16, cha: 16 }, resourceUses: {}, conditions: [], spells: [], equipment: { mainHand: 'longsword' },
  inventory: [sword, bow, { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' }] as never, ...extra,
}));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const pool = async () => (await char()).resourceUses?.['channelDivinityPaladin'] ?? resourceMax(await char(), 'channelDivinityPaladin');
function onMyTurn(types: Record<string, string> = {}, at: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(at, false, {}, { types });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(700); };
const divineSense = async () => {
  const spell: Spell = FEATURE_SPELLS['Divine Sense']!.build(await char())!;
  aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds: [ARIA] });
  await sleep(1200);
};

describe('Paladin 3', () => {
  beforeAll(async () => {
    await bootFixture('paladin3');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Channel Divinity ──
  check('Channel Divinity: 2 uses at Paladin 3 (none at 2), one back on a Short Rest, all on a Long', async () => {
    await asPaladin(3);
    assert.strictEqual(resourceMax(await char(), 'channelDivinityPaladin'), 2);
    await asPaladin(2, '');
    assert.strictEqual(resourceMax(await char(), 'channelDivinityPaladin'), 0);
    await asPaladin(3, DEVOTION, { resourceUses: { channelDivinityPaladin: 0 } });
    const c = await char();
    assert.strictEqual(applyResourceRestRegain(c, 'short')['channelDivinityPaladin'], 1);
    assert.strictEqual(applyResourceRestRegain(c, 'long')['channelDivinityPaladin'], 2);
  });

  check('Divine Sense: a Bonus Action and a Channel Divinity; names the Undead and Fiend within 60 ft, not the Beast, not one past 60 ft', async () => {
    await asPaladin(3);
    const f = onMyTurn({ z1: 'Undead', z2: 'Beast', z3: 'Fiend', z4: 'Undead' }, { z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 }, z3: { gx: 8, gy: 5 }, z4: { gx: 13, gy: 0 } });
    // Aria back to (0,5): z4 at (13,0) is then 65 ft off.
    dungeon.positions!.Aria = { gx: 0, gy: 5 };
    chats.length = 0;
    await divineSense();
    const line = chats.find(t => t.startsWith('Divine Sense')) ?? JSON.stringify([chats, blocked.at(-1)]);
    assert.match(line, /Undead \(z1\)/);
    assert.match(line, /Fiend \(z3\)/);
    assert.doesNotMatch(line, /z2/, 'a Beast is not sensed');
    assert.doesNotMatch(line, /z4/, 'past 60 ft');
    assert.strictEqual(await pool(), 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'not the action');
    f.teardown();
  });

  check('Divine Sense: out of a fight it spends a Channel Divinity too; refused with none left; a Paladin 2 has none', async () => {
    await asPaladin(3);
    chats.length = 0;
    await divineSense();
    assert.ok(chats.some(t => t.startsWith('Divine Sense')), JSON.stringify(chats));
    assert.strictEqual(await pool(), 1, 'paid from the pool out here as well');
    await asPaladin(3, DEVOTION, { resourceUses: { channelDivinityPaladin: 0 } });
    blocked.length = 0;
    await divineSense();
    assert.match(blocked.at(-1) ?? '', /No uses of Channel Divinity left/);
    await asPaladin(2, '');
    blocked.length = 0;
    await divineSense();
    assert.match(blocked.at(-1) ?? '', /don't have Divine Sense/);
  });

  // ── Oath of Devotion Spells ──
  check('Oath of Devotion Spells: Protection from Evil and Good and Shield of Faith at 3; nothing without the oath', async () => {
    assert.deepStrictEqual(levelGains('Paladin', 3, DEVOTION).spells.map(s => s.name).sort(), ['Protection from Evil and Good', 'Shield of Faith']);
    assert.ok(levelGains('Paladin', 3, DEVOTION).spells.every(s => s.source === DEVOTION));
    assert.deepStrictEqual(levelGains('Paladin', 3).spells, []);
  });

  // ── Sacred Weapon ──
  check('Sacred Weapon: free with the Attack action, a Channel Divinity; the longsword then adds Cha +3 to hit and hits Radiant', async () => {
    await asPaladin(3);
    const f = onMyTurn();
    await use('sacredWeapon');
    assert.strictEqual(await pool(), 1);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'no action spent');
    assert.ok(hasHookOf(ARIA, 'illuminationSource'), 'it sheds light');
    dealtTypes.length = 0;
    const r = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(r.breakdown.modifiers.some(m => m.label === 'Sacred Weapon' && m.value === 3), JSON.stringify(r.breakdown.modifiers));
    assert.strictEqual(r.damageType, 'Radiant');
    f.teardown();
  });

  check('Sacred Weapon: a Radiant-resistant target takes the weapon\'s own type; the bow is not imbued', async () => {
    await asPaladin(3);
    const f = onMyTurn();
    f.z['z1']!.creature!.damageResistances = ['Radiant'];
    await use('sacredWeapon');
    const r = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(r.damageType?.toLowerCase(), 'slashing', 'the better of the two');
    f.aria.actionsRemaining = 1;
    const shot = await withDice(0.5, () => plainSwing('z1', bow));
    assert.ok(!shot.breakdown.modifiers.some(m => m.label === 'Sacred Weapon'), 'only the imbued weapon');
    f.teardown();
  });

  check('Sacred Weapon: refused with a bow in hand, after the action\'s gone on something else, without uses; using it again replaces it', async () => {
    await asPaladin(3, DEVOTION, { equipment: { mainHand: 'bow' } });
    let f = onMyTurn();
    blocked.length = 0;
    await use('sacredWeapon');
    assert.match(blocked.at(-1) ?? '', /Melee weapon/);
    f.teardown();
    await asPaladin(3);
    f = onMyTurn();
    f.aria.actionsRemaining = 0; // spent on something other than the Attack action
    blocked.length = 0;
    await use('sacredWeapon');
    assert.match(blocked.at(-1) ?? '', /Attack action/);
    f.aria.attackActionTaken = true; // …but mid-Attack action it's fine
    await use('sacredWeapon');
    await use('sacredWeapon');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'sacredWeapon').length, 1, 'replaced, not stacked');
    assert.strictEqual(await pool(), 0, 'each use spends a Channel Divinity');
    blocked.length = 0;
    await use('sacredWeapon');
    assert.match(blocked.at(-1) ?? '', /No uses/);
    f.teardown();
  });

  check('Sacred Weapon: ends once she isn\'t carrying the weapon', async () => {
    await asPaladin(3);
    const f = onMyTurn();
    await use('sacredWeapon');
    assert.strictEqual(sacredWeaponLine(getStateEngine(SLUG), await char(), 'longsword').length, 1);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: (c.inventory ?? []).filter(i => i.id !== 'longsword') }));
    assert.deepStrictEqual(sacredWeaponLine(getStateEngine(SLUG), await char(), 'longsword'), [], 'dropped: no bonus');
    f.teardown();
  });

  check('Sacred Weapon: only a Devotion paladin owns it (feature-keyed)', async () => {
    assert.ok(ownsAbility({ class: 'Paladin', level: 3, classes: [{ class: 'Paladin', level: 3, subclass: DEVOTION }] } as Character, ABILITY_DEFS['sacredWeapon']!));
    assert.ok(!ownsAbility({ class: 'Paladin', level: 3, classes: [{ class: 'Paladin', level: 3 }] } as Character, ABILITY_DEFS['sacredWeapon']!));
    assert.ok(!ownsAbility({ class: 'Paladin', level: 2, classes: [{ class: 'Paladin', level: 2, subclass: DEVOTION }] } as Character, ABILITY_DEFS['sacredWeapon']!));
  });
});
