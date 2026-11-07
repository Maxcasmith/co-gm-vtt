import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { DEFAULT_HOUSE_RULES } from 'shared';
import { getCharacter, getWorldMeta, updateCharacter, writeWorldMeta } from '@/storage.ts';
import { applyEffects, resolveSpellCast } from '@/effects.ts';
import { resolvePlayerItemUse } from '@/socketHandlers/inventory.ts';
import { resolveRest } from '@/socketHandlers/rest.ts';
import { aria, blocked, told, bootFixture, shutdownFixture, check, fight, idOf, resetSlots, SLUG, saveResults, sleep, slotsUsed, spellOf, startRound, swingsSpell, withDice } from '@/spells/fixture.ts';

// Spell Scrolls (combat/runtime/scrolls.ts): read through the ordinary cast path, paid by the scroll, at the scroll's own DC
// and attack bonus. Aria is a level-5 Wizard (her own DC 14, attack +6; slots to level 3).
const scroll = (spell: string, n = 1) => ({ id: `scroll-${spell}`, type: 'consumable', name: `Spell Scroll (${spell})`, description: '', quantity: n, effect: '', actionCost: 'action', scrollSpell: spell });
const give = (...items: ReturnType<typeof scroll>[]) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => !i.scrollSpell), ...items] as never }));
const held = async (spell: string) => (await getCharacter(SLUG, idOf('Aria')))!.inventory?.find(i => i.id === `scroll-${spell}`)?.quantity ?? 0;
const read = async (spell: string, targetIds: string[], extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf(spell), slotLevel: 3, targetIds, scrollId: `scroll-${spell}`, ...extra });
  await sleep(1500);
};
const lastDc = () => (saveResults.at(-1) as unknown as { dc: number }).dc;
// The fixture campaign has no world.json until one is written.
const anyoneReads = async (on: boolean) => writeWorldMeta(SLUG, { ...(await getWorldMeta(SLUG)), houseRules: { ...DEFAULT_HOUSE_RULES, anyoneReadsScrolls: on } } as never);

describe('Spell Scrolls', () => {
  beforeAll(async () => { await bootFixture('spell-scrolls'); });
  afterAll(shutdownFixture);

  check('A scroll casts its spell at its own level and DC 13, spends no slot, and is used up', async () => {
    await give(scroll('Burning Hands', 2));
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => read('Burning Hands', ['z1'], { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.strictEqual(lastDc(), 13, "the scroll's DC, not Aria's 14");
    assert.strictEqual(saveResults.at(-1)!.outcomes.length, 1);
    assert.strictEqual((saveResults.at(-1) as unknown as { slotLevel: number }).slotLevel, 1, 'never upcast, whatever slot was asked for');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot spent');
    assert.strictEqual(await held('Burning Hands'), 1, 'one scroll used up');
    await resetSlots(); f.teardown();
  });

  check("A spell off the reader's class list is refused (the scroll kept) — unless the house rule lets anyone read", async () => {
    await give(scroll('Inflict Wounds'));
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await read('Inflict Wounds', ['z1']);
    assert.strictEqual(blocked.at(-1), "Inflict Wounds isn't on your class's spell list");
    assert.strictEqual(await held('Inflict Wounds'), 1);
    await anyoneReads(true);
    f.aria.refillResources();
    await withDice(0, () => read('Inflict Wounds', ['z1']));
    assert.strictEqual(lastDc(), 13);
    assert.strictEqual(await held('Inflict Wounds'), 0);
    await anyoneReads(false);
    await resetSlots(); f.teardown();
  });

  check("A spell attack off a scroll rolls the scroll's +5, not the reader's own", async () => {
    await give(scroll('Fire Bolt'));
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'], scrollId: 'scroll-Fire Bolt' });
    await sleep(1500);
    assert.strictEqual((swingsSpell.at(-1) as { attackBonus: number }).attackBonus, 5);
    assert.strictEqual(await held('Fire Bolt'), 0, 'a cantrip scroll is used up too');
    f.teardown();
  });

  check('Out of a fight (chat / DM path): the spell applies and the scroll pays', async () => {
    await give(scroll('False Life'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
    const r = await withDice(0, () => resolveSpellCast(SLUG, 'Aria', 'False Life', undefined, 'scroll-False Life'));
    assert.ok(r.ok, r.reason);
    assert.ok(((await getCharacter(SLUG, idOf('Aria')))!.tempHp ?? 0) > 0, 'False Life applied');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual(await held('False Life'), 0);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
  });

  check('A spell above every slot needs Arcana (DC 10 + level); failing crumbles the scroll and casts nothing', async () => {
    await give(scroll('Ice Storm'));
    const r = await withDice(0, () => resolveSpellCast(SLUG, 'Aria', 'Ice Storm', undefined, 'scroll-Ice Storm'));
    assert.strictEqual(r.reason, 'The scroll of Ice Storm crumbles — Arcana 7 vs DC 14.');
    assert.strictEqual(await held('Ice Storm'), 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });

  check('Picked up by name ("Scroll of False Life") it becomes a real scroll; using it from chat or the DM casts the spell', async () => {
    await give();
    await applyEffects(SLUG, [{ type: 'inventory_add', player: 'Aria', items: [{ id: 'scroll-of-false-life', type: 'item', name: 'Scroll of False Life', description: '', quantity: 1 } as never] }], ['Aria']);
    const got = (await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.id === 'scroll-of-false-life')!;
    assert.deepStrictEqual([got.type, got.scrollSpell], ['consumable', 'False Life']);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
    const refused = await withDice(0, () => resolvePlayerItemUse(SLUG, { characterId: idOf('Aria'), characterName: 'Aria', itemId: got.id }));
    assert.strictEqual(refused, undefined);
    assert.ok(((await getCharacter(SLUG, idOf('Aria')))!.tempHp ?? 0) > 0, 'False Life applied');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(!(await getCharacter(SLUG, idOf('Aria')))!.inventory!.some(i => i.id === got.id), 'used up');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
  });

  check('Learn: a Wizard with the gold and Calligrapher\'s Supplies starts a project (gold paid, scroll gone); rests fill it into the spellbook', async () => {
    const learn = async () => { aria.emit('scroll:learn', { characterId: idOf('Aria'), itemId: 'scroll-Fireball' }); await sleep(800); };
    const supplies = { id: 'calligraphers-supplies', name: "Calligrapher's Supplies", description: '', quantity: 1 };
    await give(scroll('Fireball'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, gold: 100, silver: 0, platinum: 0, electrum: 0, bronze: 0, spellbook: [] }));
    await learn();
    assert.strictEqual(told.at(-1), "No Calligrapher's Supplies");
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), supplies] as never }));
    await learn();
    assert.strictEqual(told.at(-1), 'Not enough gold — needs 150 gp');
    assert.strictEqual(await held('Fireball'), 1, 'refused: the scroll is kept');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, gold: 200 }));
    await learn();
    const me = (await getCharacter(SLUG, idOf('Aria')))!;
    assert.strictEqual(me.gold, 50);
    assert.strictEqual(await held('Fireball'), 0);
    const project = me.projects!.find(p => p.spell === 'Fireball')!;
    assert.deepStrictEqual([project.hoursDone, project.hoursNeeded], [0, 6]);
    const rest = (restType: 'short' | 'long') => resolveRest(SLUG, new Map([[idOf('Aria'), { resting: true, restType, hitDiceSpent: 0, study: { projectId: project.id, hours: 9 } }]]));
    await rest('short');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.projects![0]!.hoursDone, 1, 'a Short Rest gives 1 hour at most');
    await rest('long'); await rest('long');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.projects![0]!.hoursDone, 5);
    await rest('long');
    const after = (await getCharacter(SLUG, idOf('Aria')))!;
    assert.deepStrictEqual([after.projects, after.spellbook], [[], ['Fireball']]);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellbook: [], inventory: (c.inventory ?? []).filter(i => i.id !== supplies.id) }));
    await resetSlots();
  });

  check("A scroll the reader doesn't carry is refused", async () => {
    await give();
    const r = await resolveSpellCast(SLUG, 'Aria', 'Sleep', undefined, 'scroll-Sleep');
    assert.strictEqual(r.reason, "You don't have a scroll of Sleep");
  });
});

