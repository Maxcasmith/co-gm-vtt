import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { ITEM_TEMPLATES, itemFromDesign, powerSpell, type Item } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { rechargeAll } from '@/combat/runtime/magicItems.ts';
import { registerMagicItemHooks } from '@/combat/stateEngine/hooks/MagicItemHooks.ts';
import { getStateEngine } from '@/state.ts';
import { aria, blocked, bootFixture, check, creatureAttack, fight, hpOf, idOf, plainSwing, resetSlots, saveResults, shutdownFixture, sleep, slotsUsed, spellOf, SLUG, startRound, sword, withDice, conditionsOf } from '@/spells/fixture.ts';

// Magic items built from parts in a fight: an on-hit part (Flame Tongue), a charged power cast as a one-off spell at the
// item's DC (Pipes of Haunting), a charged spell (Wand of Magic Missiles), a trigger (Periapt of Wound Closure), recharge.
const made = (name: string, id: string) => itemFromDesign(ITEM_TEMPLATES.find(t => t.name === name)!, id);
const carry = (items: Item[], attuned: string[] = []) => updateCharacter(SLUG, idOf('Aria'), c => ({
  ...c, attuned, inventory: [...(c.inventory ?? []).filter(i => !i.design), ...items] as never,
}));
const chargesOf = async (id: string) => (await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.id === id)!.charges;

describe('Magic items built from parts', () => {
  beforeAll(async () => { await bootFixture('magic-items'); });
  afterAll(shutdownFixture);

  check('Flame Tongue: 2d6 Fire on its own hits, only while attuned', async () => {
    const ft = made('Flame Tongue', 'ft');
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    registerMagicItemHooks(getStateEngine(SLUG), idOf('Aria')); // the fixture's fight skips fight-join registration
    await carry([ft]);
    await withDice(0.999, () => plainSwing('z1', ft as typeof sword));
    const unattuned = 100 - hpOf(f, 'z1');
    await carry([ft], ['ft']);
    f.aria.refillResources();
    await withDice(0.999, () => plainSwing('z1', ft as typeof sword));
    assert.strictEqual(100 - hpOf(f, 'z1') - unattuned, unattuned + 12, 'the same hit, plus 2d6 at their highest');
    f.teardown();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' } }));
  });

  check('Pipes of Haunting: a charge casts its tune at DC 15 — Frightened on a failed save; refused without wind proficiency', async () => {
    const pipes = made('Pipes of Haunting', 'pipes');
    const part = pipes.design!.parts.findIndex(p => p.kind === 'power');
    const play = () => { aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: powerSpell(pipes.name, pipes.design!.parts[part] as never), slotLevel: 1, targetIds: ['z1'], itemCast: { itemId: 'pipes', part } }); return sleep(1500); };
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await carry([pipes]);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, toolProficiencies: [] }));
    await play();
    assert.strictEqual(blocked.at(-1), 'Pipes of Haunting needs proficiency with wind instruments.');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, toolProficiencies: ['Flute'] }));
    await withDice(0, play);
    assert.strictEqual((saveResults.at(-1) as unknown as { dc: number }).dc, 15);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened']);
    assert.strictEqual(await chargesOf('pipes'), 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    f.teardown();
  });

  check('Wand of Magic Missiles: a charge casts the spell, no slot; out of charges it is refused; dawns bring 1d6+1 back', async () => {
    const wand = { ...made('Wand of Magic Missiles', 'wand'), charges: 1 };
    const zap = () => { aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Magic Missile'), slotLevel: 1, targetIds: ['z1', 'z1', 'z1'], itemCast: { itemId: 'wand', part: 0 } }); return sleep(1500); };
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await carry([wand]);
    await withDice(0.5, zap);
    assert.ok(hpOf(f, 'z1') < 100, 'the darts land');
    assert.strictEqual(await chargesOf('wand'), 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.aria.refillResources();
    await zap();
    assert.strictEqual(blocked.at(-1), 'Wand of Magic Missiles has 0 charges left.');
    f.teardown();
    await advanceClock(SLUG, 86400);
    await withDice(0, () => rechargeAll(SLUG, idOf('Aria')));
    assert.strictEqual(await chargesOf('wand'), 2, 'one dawn: 1d6+1 at its lowest');
    await resetSlots();
  });

  check('Periapt of Wound Closure: dropping to 0 HP, its wearer is stabilized', async () => {
    await carry([made('Periapt of Wound Closure', 'periapt')], ['periapt']);
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f); // Bex too, so Aria going down isn't the whole party
    registerMagicItemHooks(getStateEngine(SLUG), idOf('Aria'));
    f.aria.currentHp = 5;
    await withDice(0.999, () => creatureAttack(f, 'z1', { name: 'Maul', bonus: 20, damage: '4d12', damageType: 'Bludgeoning' }));
    await sleep(800);
    assert.strictEqual(f.aria.currentHp, 0);
    assert.strictEqual(f.aria.deathSaves.stable, true);
    f.teardown();
    await carry([]);
    await resetSlots();
  });
});
