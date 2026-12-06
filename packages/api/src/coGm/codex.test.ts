// The players' codex in a co-GM game (docs/CO-GM.md, chunk 3): the GM reveals an NPC, a place, a faction or a lore
// section to some players, and those players see its public lines. A secret, a motive, DM notes, notes, the background
// part or a faction's plans must never reach a player, whatever is revealed.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type CodexEntry, type WorldMeta } from 'shared';
import { aria, bootFixture, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { updateEntityMeta, writeEntityPart } from '@/storageEntities.ts';
import { saveWorld, writeLore } from '@/coGm/worldEntities.ts';
import { codexFor, revealCodex } from '@/coGm/codex.ts';
import { writeCampaignFile } from '@/storage.ts';

let url = '';
let original: WorldMeta;
const SECRETS = ['Smuggles letters', 'Keep the ferry', 'The rope is fraying', 'Hums when lying', 'Owes the guild', 'Every crossing', 'Tolls and threats', 'A missive line', 'Background piece'];

const gmSeat = () => new Promise<{ s: Socket; refused: string[] }>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  const refused: string[] = [];
  s.on('gm:refused', ({ reason }: { reason: string }) => refused.push(reason));
  s.on('connect', () => resolve({ s, refused }));
  s.on('connect_error', reject);
});

beforeAll(async () => {
  await bootFixture('cogm-codex');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveWorld(SLUG, 'location', { form: { name: 'The Low Ferry', description: 'A barge on a rope.', kind: 'dock', in: '', people: [], dmNotes: 'The rope is fraying.' }, notes: 'Hums when lying' });
  await saveWorld(SLUG, 'faction', { form: { name: 'The Rope Guild', description: 'Ferry keepers.', region: '', seat: 'the-low-ferry', goals: 'Every crossing.', methods: 'Tolls and threats.', extra: '' } });
  await saveWorld(SLUG, 'npc', {
    form: { name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: 'the-low-ferry', personality: 'Careful.', motivation: 'Keep the ferry.', secret: 'Smuggles letters.', faction: 'The Rope Guild', crossFactionTie: 'Owes the guild', extra: '**Posted:** A missive line\n' },
    notes: 'Hums when lying',
  });
  await writeEntityPart(SLUG, 'npc', 'odile-varn', 'background', '## What they know\n**Secret:** Background piece\n');
  await updateEntityMeta(SLUG, 'npc', 'odile-varn', m => { m.portrait = '/faces/odile.png'; });
  await writeLore(SLUG, 'History', 'The river rose.');
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => { await writeCampaignFile(SLUG, 'codex.json', '{}'); });

describe('what a player sees', () => {
  it('nothing until the GM reveals it, and only to the players it was revealed to', async () => {
    expect(await codexFor(SLUG, 'Aria')).toEqual([]);
    await revealCodex(SLUG, 'npc/odile-varn', ['Aria']);
    expect((await codexFor(SLUG, 'Aria')).map(e => e.name)).toEqual(['Odile Varn']);
    expect(await codexFor(SLUG, 'Bex')).toEqual([]);
  });

  it("an NPC's public lines and face; their place's name only once the place is known too", async () => {
    await revealCodex(SLUG, 'npc/odile-varn', ['Aria']);
    const [odile] = await codexFor(SLUG, 'Aria');
    expect(odile).toMatchObject({ key: 'npc/odile-varn', kind: 'npc', portrait: '/faces/odile.png' });
    expect(odile!.lines).toEqual(expect.arrayContaining([{ label: 'Role', text: 'Ferry keeper' }, { label: 'Personality', text: 'Careful.' }]));
    expect(JSON.stringify(odile)).not.toContain('The Low Ferry');
    await revealCodex(SLUG, 'location/the-low-ferry', ['Aria']);
    expect((await codexFor(SLUG, 'Aria')).find(e => e.kind === 'npc')!.lines).toContainEqual({ label: 'Found at', text: 'The Low Ferry' });
  });

  it('never a secret, a motive, DM notes, notes, the background or a faction\'s plans, with everything revealed', async () => {
    for (const key of ['npc/odile-varn', 'location/the-low-ferry', 'faction/the-rope-guild', 'lore/History']) await revealCodex(SLUG, key, ['Aria']);
    const all = await codexFor(SLUG, 'Aria');
    expect(all).toHaveLength(4);
    const sent = JSON.stringify(all);
    for (const s of SECRETS) expect(sent).not.toContain(s);
    expect(all.find(e => e.kind === 'lore')).toMatchObject({ name: 'History', lines: [{ label: 'History', text: 'The river rose.' }] });
  });

  it('refuses an entry that does not exist, a player not in the game, and a bad key', async () => {
    await expect(revealCodex(SLUG, 'npc/nobody', ['Aria'])).rejects.toThrow('No such entry');
    await expect(revealCodex(SLUG, 'npc/odile-varn', ['Zed'])).rejects.toThrow("Zed isn't in this game");
    await expect(revealCodex(SLUG, '../meta', ['Aria'])).rejects.toThrow('No such entry');
    await expect(revealCodex(SLUG, 'lore/Secrets', ['Aria'])).rejects.toThrow('No such entry');
  });
});

describe('over the sockets', () => {
  it("the GM's reveal reaches the player; codex:get answers; a player can't reveal", async () => {
    const got: CodexEntry[][] = [];
    aria.on('codex:entries', (e: CodexEntry[]) => got.push(e));
    const gm = await gmSeat();
    gm.s.emit('gm:codex:reveal', { key: 'npc/odile-varn', players: ['Aria'] });
    await sleep(500);
    expect(gm.refused).toEqual([]);
    expect(got.at(-1)!.map(e => e.name)).toEqual(['Odile Varn']);
    aria.emit('codex:get' as never);
    await sleep(300);
    expect(got.at(-1)!.map(e => e.name)).toEqual(['Odile Varn']);
    aria.emit('gm:codex:reveal' as never, { key: 'lore/History', players: ['Aria'] } as never);
    await sleep(300);
    expect((await codexFor(SLUG, 'Aria')).map(e => e.name)).toEqual(['Odile Varn']);
    gm.s.emit('gm:codex:reveal', { key: 'npc/nobody', players: ['Aria'] });
    await sleep(300);
    expect(gm.refused).toEqual(['No such entry']);
    gm.s.close();
    aria.off('codex:entries');
  });
});
