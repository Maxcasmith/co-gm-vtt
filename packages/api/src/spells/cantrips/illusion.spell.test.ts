import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getCharacter } from '@/storage.ts';
import { toClientDungeon } from '@/dungeon/index.ts';
import { SLUG, aria, bootFixture, cast, check, dungeon, fight, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

describe('Cantrips: illusion', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-illusion');
  });
  afterAll(shutdownFixture);
  check('Dancing Lights: castable without a target mid-fight, glows around the caster, takes concentration', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Dancing Lights', [idOf('Aria')]);
    assert.strictEqual(dungeon.lightSources?.Aria, 10);
    const conditions = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(conditions.includes('Concentrating'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('Minor Illusion: placing it hides the DC; studying it with a good roll makes it faint to you alone; casting again replaces it', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Minor Illusion', [], { originGx: 6, originGy: 5 });
    let marker = dungeon.entities.find(e => e.illusion);
    assert.ok(marker, 'placed');
    assert.strictEqual(toClientDungeon(dungeon).entities.find(e => e.id === marker!.id)!.illusion!.dc, undefined, 'the DC is the caster\'s secret');
    const caster = marker.illusion!.casterId;
    marker.illusion!.casterId = 'someone-else'; // Aria is the only socket here, and the caster never Studies her own image
    f.aria.refillResources();
    await withDice(0, () => { aria.emit('combat:illusion:investigate', { targetId: marker!.id, investigatorId: idOf('Aria') }); return sleep(1000); });
    assert.deepStrictEqual(marker!.illusion!.seenBy, [], 'a roll of 1 does not see through it');
    f.aria.refillResources();
    await withDice(0.999, () => { aria.emit('combat:illusion:investigate', { targetId: marker!.id, investigatorId: idOf('Aria') }); return sleep(1000); });
    assert.deepStrictEqual(marker!.illusion!.seenBy, [idOf('Aria')], 'a natural 20 does');
    marker.illusion!.casterId = caster;
    f.aria.refillResources();
    await cast('Minor Illusion', [], { originGx: 7, originGy: 5 });
    assert.strictEqual(dungeon.entities.filter(e => e.illusion).length, 1, 'recasting ends the earlier one');
    dungeon.entities = [];
    f.teardown();
  });


});
