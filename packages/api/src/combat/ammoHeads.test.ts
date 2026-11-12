// Special ammunition heads and the Wet condition end to end on the spell fixture's real server: the picked stack is the
// one fired (never a head by default), each burst lands hit or miss, and Wet changes what fire, frost and lightning do.
//   LLM_STUB=1 npx vitest run src/combat/ammoHeads.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Weapon } from 'shared';
import { specialAmmo, srdWeapon } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import { SLUG, bootFixture, cast, check, dungeon, fight, hpOf, idOf, shutdownFixture, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const bow = { ...srdWeapon('Shortbow'), type: 'weapon' } as Weapon;
const piece = (id: string) => ({ ...specialAmmo().find(a => a.id === id)!, quantity: 2 });
const arrows = { id: 'arrows', name: 'Arrow', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' };
const fresh = () => fightOf(SLUG, ARIA)!.findParticipant(ARIA)!.refillResources();
const shoot = async (targetId: string, ammoId?: string) => {
  fresh();
  await resolvePlayerAttack(SLUG, { attackerId: ARIA, attackerName: 'Aria', targetId, weapon: bow, actionType: 'action', ...(ammoId ? { ammoId } : {}) });
};
const qty = async (id: string) => (await getCharacter(SLUG, ARIA))!.inventory?.find(i => i.id === id)?.quantity ?? 0;
const has = (f: ReturnType<typeof fight>, id: string, name: string) => f.z[id]!.creature!.conditions.some(c => c.name === name);
// Every d20 13 (hits AC 8; the weak zombies fail every DC 13 save), every d4 3, every d6 4.
const HIT = 0.6, MISS = 0;

describe('Special ammunition heads', () => {
  beforeAll(async () => {
    await bootFixture('ammo-heads');
    await updateCharacter(SLUG, ARIA, c => ({
      ...c, inventory: [...(c.inventory ?? []), bow, piece('arrow-of-fire'), arrows, piece('arrow-of-water'), piece('arrow-of-frost'), piece('arrow-of-lightning'), piece('arrow-of-thunder'), piece('arrow-of-radiant')] as never,
      equipment: { ...c.equipment, mainHand: bow.id },
    }));
  });
  afterAll(shutdownFixture);

  check('a shot without a pick spends a plain arrow, never a head', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await withDice(HIT, () => shoot('z1'));
    assert.strictEqual(await qty('arrows'), 19);
    assert.strictEqual(await qty('arrow-of-fire'), 2);
    f.teardown();
  });

  check('Fire: weapon damage plus a 5 ft burst on everyone near, and burning ground', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 7, gy: 5 }, z3: { gx: 11, gy: 5 } });
    dungeon.hazardCells = [];
    await withDice(HIT, () => shoot('z1', 'arrow-of-fire'));
    assert.strictEqual(await qty('arrow-of-fire'), 1, 'one piece spent');
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4 - 6, 'shortbow 1d6 + 2d4 fire');
    assert.strictEqual(hpOf(f, 'z2'), 94, 'caught in the burst');
    assert.strictEqual(hpOf(f, 'z3'), 100, 'out of it');
    assert.ok(dungeon.hazardCells?.some(h => h.saveEffect?.damageType === 'Fire'), 'the ground burns');
    f.teardown();
  });

  check('the burst goes off on a miss too', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await withDice(MISS, () => shoot('z1', 'arrow-of-fire'));
    assert.strictEqual(hpOf(f, 'z1'), 98, 'no weapon damage, 2d4 fire at its lowest');
    f.teardown();
  });

  check('Water soaks; fire on a Wet creature is halved and dries it; frost freezes it', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 7, gy: 5 } });
    await withDice(HIT, () => shoot('z1', 'arrow-of-water'));
    assert.ok(has(f, 'z1', 'Wet') && has(f, 'z2', 'Wet'), 'both soaked');
    const before = hpOf(f, 'z2');
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []), piece('arrow-of-fire')] as never }));
    await withDice(HIT, () => shoot('z1', 'arrow-of-fire'));
    assert.strictEqual(hpOf(f, 'z2'), before - 3, '6 fire halved');
    assert.ok(!has(f, 'z2', 'Wet'), 'dried');
    await withDice(HIT, () => shoot('z1', 'arrow-of-water'));
    await withDice(HIT, () => shoot('z1', 'arrow-of-frost'));
    assert.ok(has(f, 'z1', 'Restrained') && !has(f, 'z1', 'Wet'), 'frozen');
    f.teardown();
  });

  check('Lightning: +1d4 on a Wet creature and arcs to every Wet one near', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 7, gy: 5 }, z3: { gx: 8, gy: 7 } });
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'arrow-of-water'), piece('arrow-of-water')] as never }));
    await withDice(HIT, () => shoot('z1', 'arrow-of-water'));
    assert.ok(!has(f, 'z3', 'Wet'));
    const [h1, h2, h3] = ['z1', 'z2', 'z3'].map(id => hpOf(f, id));
    await withDice(HIT, () => shoot('z1', 'arrow-of-lightning'));
    assert.strictEqual(hpOf(f, 'z1'), h1! - 4 - 6 - 3, 'weapon + 2d4 + Wet 1d4');
    assert.strictEqual(hpOf(f, 'z2'), h2! - 6 - 3, 'arced to the Wet one');
    assert.strictEqual(hpOf(f, 'z3'), h3!, 'the dry one is passed over');
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'reactionLock').length > 0, 'no reactions');
    f.teardown();
  });

  check('Thunder pushes; Radiant adds 1d6 and outlines', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await withDice(HIT, () => shoot('z1', 'arrow-of-thunder'));
    assert.deepStrictEqual(dungeon.positions?.z1, { gx: 8, gy: 5 }, 'pushed 10 ft back');
    const before = hpOf(f, 'z1');
    await withDice(HIT, () => shoot('z1', 'arrow-of-radiant'));
    assert.strictEqual(hpOf(f, 'z1'), before - 4 - 4, 'weapon + 1d6 radiant');
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'grantAdvantage').length > 0, 'outlined');
    f.teardown();
  });

  check("Create or Destroy Water's Rain leaves creatures in it Wet", async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await cast('Create or Destroy Water', [], { chosenMode: 'Rain', originGx: 6, originGy: 5 });
    assert.ok(has(f, 'z1', 'Wet'));
    f.teardown();
  });
});
