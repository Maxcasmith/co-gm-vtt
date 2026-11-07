import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { ITEM_TEMPLATES, toolItem } from 'shared';
import { getCharacter, getWorldMeta, updateCharacter, writeWorldMeta } from '@/storage.ts';
import { resolveRest } from '@/socketHandlers/rest.ts';
import { openDowntime, downtimeWindow } from '@/downtime.ts';
import { startShopping } from '@/shops/trade.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { advanceClock } from '@/effects.ts';
import { aria, bootFixture, idOf, shutdownFixture, sleep, SLUG, told, check } from '@/spells/fixture.ts';

// Crafting projects (socketHandlers/crafting.ts) and downtime (downtime.ts) over a real socket. Not a spell, but the spell
// fixture is the one with a server, a campaign and a connected hero.
const me = async () => (await getCharacter(SLUG, idOf('Aria')))!;
const emit = async (event: string, payload: Record<string, unknown>) => { aria.emit(event as never, { characterId: idOf('Aria'), ...payload } as never); await sleep(700); };
const opened: { hours: number }[] = [];

describe('Crafting and downtime', () => {
  beforeAll(async () => {
    await bootFixture('crafting');
    aria.on('downtime:open', (d: { hours: number }) => opened.push(d));
  });
  afterAll(shutdownFixture);

  check("Prepare needs the tool carried and proficiency; supplies only in a shop, paid at half the price", async () => {
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, toolProficiencies: [], projects: [], gold: 20, silver: 0, bronze: 0, electrum: 0, platinum: 0 }));
    await emit('craft:prepare', { recipeId: 'longsword' });
    assert.strictEqual(told.at(-1), "No Smith's Tools");
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), toolItem("Smith's Tools")] }));
    await emit('craft:prepare', { recipeId: 'longsword' });
    assert.strictEqual(told.at(-1), "Not proficient with Smith's Tools");
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, toolProficiencies: ["Smith's Tools"] }));
    await emit('craft:prepare', { recipeId: 'longsword' });
    const p = (await me()).projects![0]!;
    assert.deepStrictEqual([p.kind, p.label, p.hoursNeeded, p.supplied], ['craft', 'Longsword', 12, false]);

    await emit('craft:supplies', { projectId: p.id });
    assert.strictEqual(told.at(-1), 'You are not in a shop.');
    await writeWorldMeta(SLUG, { ...(await getWorldMeta(SLUG)), testBattle: true } as never);
    await startShopping(SLUG, await me(), 'the smith');
    await emit('craft:supplies', { projectId: p.id });
    const after = await me();
    assert.strictEqual(after.projects![0]!.supplied, true);
    assert.strictEqual((after.gold ?? 0) * 100 + (after.silver ?? 0) * 10 + (after.bronze ?? 0), 2000 - 750, '7.5 gp of supplies');
    await writeWorldMeta(SLUG, { ...(await getWorldMeta(SLUG)), testBattle: false } as never);
  });

  check('A rest puts its hours in; a downtime day splits the hours to 22:00 (refusing more) and moves the clock there; a finished craft is in the pack', async () => {
    const id = (await me()).projects![0]!.id;
    await resolveRest(SLUG, new Map([[idOf('Aria'), { resting: true, restType: 'short', hitDiceSpent: 0, study: { projectId: id, hours: 1 } }]]));
    assert.strictEqual((await me()).projects![0]!.hoursDone, 1);

    // To noon of the next day: ten hours before 22:00.
    const now = await getWorldTimeSecs(SLUG);
    await advanceClock(SLUG, (Math.floor(now / 86400) + 1) * 86400 + 12 * 3600 - now);
    assert.strictEqual(downtimeWindow(await getWorldTimeSecs(SLUG)).hours, 10);
    await openDowntime(SLUG, [idOf('Aria')]);
    await sleep(300);
    assert.strictEqual(opened.at(-1)?.hours, 10);
    const refused: string[] = [];
    aria.once('downtime:refused', ({ error }: { error: string }) => refused.push(error));
    aria.emit('downtime:submit', { plan: { [id]: 11 } }); await sleep(500);
    assert.strictEqual(refused[0], 'Only 10 hours until 22:00');
    aria.emit('downtime:submit', { plan: { [id]: 10 } }); await sleep(1200);
    assert.strictEqual((await me()).projects![0]!.hoursDone, 11);
    assert.strictEqual((await getWorldTimeSecs(SLUG)) % 86400, 22 * 3600, 'the clock lands on 22:00');

    await advanceClock(SLUG, 12 * 3600); // 10:00 the next day
    await openDowntime(SLUG, [idOf('Aria')]);
    aria.emit('downtime:submit', { plan: { [id]: 1 } }); await sleep(1500);
    const done = await me();
    assert.strictEqual(done.projects!.length, 0);
    const sword = done.inventory!.filter(i => i.name === 'Longsword' && i.id !== 'longsword');
    assert.strictEqual(sword.length, 1, 'a new Longsword, its own item');
    assert.ok(told.some(t => t === 'Aria finishes crafting Longsword.'));
  });

  check('Commission: paid at the shop price now, refused before its days pass, collected after as its own item', async () => {
    await writeWorldMeta(SLUG, { ...(await getWorldMeta(SLUG)), testBattle: true } as never);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, gold: 20, silver: 0, bronze: 0, electrum: 0, platinum: 0 }));
    const views: { orders: { id: string; ready: boolean }[] }[] = [];
    aria.on('shop:update', (v: (typeof views)[number]) => views.push(v));
    await startShopping(SLUG, await me(), 'the smith', 'commission');
    const swords = async () => (await me()).inventory!.filter(i => i.name === 'Longsword').length;
    const before = await swords();
    await emit('shop:commission', { recipeId: 'longsword' });
    assert.strictEqual((await me()).gold, 5, '15 gp');
    const order = views.at(-1)!.orders[0]!;
    assert.strictEqual(order.ready, false);
    await emit('shop:collect', { orderId: order.id });
    assert.strictEqual(told.at(-1), "Longsword isn't ready yet.");
    await advanceClock(SLUG, 2 * 86400);
    await emit('shop:collect', { orderId: order.id });
    assert.strictEqual(await swords(), before + 1);
    assert.strictEqual(views.at(-1)!.orders.length, 0);
    await writeWorldMeta(SLUG, { ...(await getWorldMeta(SLUG)), testBattle: false } as never);
  });

  check('A magic item design: refused with what is missing, then prepared as a Mystic-supplied project of its rarity', async () => {
    const pipes = { ...ITEM_TEMPLATES.find(t => t.name === 'Pipes of Haunting')! } as Record<string, unknown>;
    delete pipes.rarity;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, projects: [], toolProficiencies: [], inventory: (c.inventory ?? []).filter(i => i.name !== "Woodcarver's Tools") }));
    await emit('craft:prepare', { design: pipes });
    assert.strictEqual(told.at(-1), "Can't craft Pipes of Haunting: Woodcarver's Tools in your pack");
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, toolProficiencies: ["Woodcarver's Tools"], inventory: [...(c.inventory ?? []), toolItem("Woodcarver's Tools")] }));
    await emit('craft:prepare', { design: { ...pipes, parts: [...(pipes.parts as unknown[]), { kind: 'onHit', dice: '99d99', damageType: 'Fire' }] } });
    const p = (await me()).projects![0]!;
    assert.deepStrictEqual([p.label, p.hoursNeeded, p.costGp, p.trades], ['Pipes of Haunting', 80, 200, ['mystic']]);
    assert.strictEqual(p.item?.design?.parts.length, 2, 'the junk part was dropped');
  });
});
