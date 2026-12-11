// The GM's world editors on disk (docs/CO-GM.md, chunk 3): NPCs, places and factions saved as the same entity files the
// Planning VDM writes, the lore as world.md's sections, and nothing deleted while something else still points at it.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { GmFactionForm, GmNpcForm, GmPlaceForm } from 'shared';
import { deleteCampaign } from '@/storage.ts';
import { readEntity, writeEntityPart } from '@/storageEntities.ts';
import { readCampaignFile, upsertQuests } from '@/storageWorld.ts';
import { deleteWorld, listWorld, readLore, readWorld, saveWorld, writeLore } from '@/coGm/worldEntities.ts';

const SLUG = '__test-gm-world__';
const npc = (over: Partial<GmNpcForm> = {}): GmNpcForm => ({
  name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: '',
  personality: 'Counts every coin twice.', motivation: 'Keep the ferry running.', secret: 'She smuggles letters.',
  faction: 'Independent', crossFactionTie: '', extra: '', ...over,
});
const place = (over: Partial<GmPlaceForm> = {}): GmPlaceForm => ({ name: 'The Low Ferry', description: 'A barge on a rope.', kind: 'dock', in: '', people: [], dmNotes: '', ...over });
const faction = (over: Partial<GmFactionForm> = {}): GmFactionForm => ({ name: 'The Rope Guild', description: 'Ferry keepers.', region: '', seat: '', goals: 'Every crossing.', methods: 'Tolls.', extra: '', ...over });

afterEach(async () => { await deleteCampaign(SLUG); });
afterAll(async () => { await deleteCampaign(SLUG); });

describe('saving and reading', () => {
  it('writes a new NPC as the VDM would, with its notes, and reads it back', async () => {
    const slug = await saveWorld(SLUG, 'npc', { form: npc(), notes: '## Observed\n- Hums at work.' });
    expect(slug).toBe('odile-varn');
    expect(await readEntity(SLUG, 'npc', slug, ['profile'])).toContain('**Role:** Ferry keeper | **Race:** Human');
    expect(await readWorld(SLUG, 'npc', slug)).toEqual({ kind: 'npc', slug, form: { ...npc(), portrait: expect.stringContaining('/api/npc-faces/') }, notes: '## Observed\n- Hums at work.' });
    expect(await listWorld(SLUG, 'npc')).toMatchObject([{ kind: 'npc', slug, name: 'Odile Varn', role: 'Ferry keeper', faction: 'Independent', portrait: expect.stringContaining('/api/npc-faces/') }]);
  });

  it('gives a second of the same name its own slug, and saves over a slug it is given', async () => {
    await saveWorld(SLUG, 'npc', { form: npc() });
    expect(await saveWorld(SLUG, 'npc', { form: npc() })).toBe('odile-varn-2');
    await saveWorld(SLUG, 'npc', { slug: 'odile-varn', form: npc({ role: 'Toll keeper' }) });
    expect((await readWorld(SLUG, 'npc', 'odile-varn'))!.form.role).toBe('Toll keeper');
  });

  it("puts an NPC in their place's People here, and moves them when they're placed elsewhere", async () => {
    await saveWorld(SLUG, 'location', { form: place() });
    await saveWorld(SLUG, 'location', { form: place({ name: 'The Mill' }) });
    await saveWorld(SLUG, 'npc', { form: npc({ foundAt: 'the-low-ferry' }) });
    expect((await readWorld(SLUG, 'location', 'the-low-ferry'))!.form).toMatchObject({ people: ['odile-varn'] });
    // Saved from the form, Found at stays: only placing them (a settlement's building) moves them.
    await saveWorld(SLUG, 'npc', { slug: 'odile-varn', form: npc({ foundAt: 'the-mill' }) });
    expect((await readWorld(SLUG, 'npc', 'odile-varn'))!.form.foundAt).toBe('the-low-ferry');
    await saveWorld(SLUG, 'npc', { slug: 'odile-varn', form: npc({ foundAt: 'the-mill' }) }, { placing: true });
    expect((await readWorld(SLUG, 'location', 'the-low-ferry'))!.form).toMatchObject({ people: [] });
    expect((await readWorld(SLUG, 'location', 'the-mill'))!.form).toMatchObject({ people: ['odile-varn'] });
  });

  it("keeps a faction's colour out of its profile, lists it, and clears it", async () => {
    const slug = await saveWorld(SLUG, 'faction', { form: faction({ colour: '#AA3311' }) });
    expect((await readWorld(SLUG, 'faction', slug))!.form.colour).toBe('#aa3311');
    expect(await listWorld(SLUG, 'faction')).toMatchObject([{ slug, colour: '#aa3311' }]);
    await saveWorld(SLUG, 'faction', { slug, form: faction() });
    expect((await readWorld(SLUG, 'faction', slug))!.form).toEqual(faction());
    await expect(saveWorld(SLUG, 'faction', { form: faction({ colour: 'red' }) })).rejects.toThrow('Pick a colour');
  });

  it("keeps an uploaded picture through a race change, refuses one from off-site, and drops it for a face again", async () => {
    const pic = `/api/campaigns/${SLUG}/gm/uploads/0f8fad5b-d9cb-469f-a165-70867728950e.webp`;
    const slug = await saveWorld(SLUG, 'npc', { form: npc({ portrait: pic }) });
    expect((await readWorld(SLUG, 'npc', slug))!.form.portrait).toBe(pic);
    expect((await listWorld(SLUG, 'npc')).find(p => p.slug === slug)).toMatchObject({ portrait: pic });
    await saveWorld(SLUG, 'npc', { slug, form: npc({ race: 'Dwarf' }) });
    expect((await readWorld(SLUG, 'npc', slug))!.form.portrait).toBe(pic);
    await saveWorld(SLUG, 'npc', { slug, form: npc({ portrait: '' }) });
    expect((await readWorld(SLUG, 'npc', slug))!.form.portrait).not.toBe(pic);
    await expect(saveWorld(SLUG, 'npc', { slug, form: npc({ portrait: 'https://evil.example/x.png' }) })).rejects.toThrow('Upload the picture first');
    await expect(saveWorld(SLUG, 'npc', { slug, form: npc({ portrait: '/api/campaigns/other/gm/uploads/0f8fad5b-d9cb-469f-a165-70867728950e.webp' }) })).rejects.toThrow('Upload the picture first');
  });

  it('refuses a missing name, a place that does not exist, and text that is too long', async () => {
    await expect(saveWorld(SLUG, 'npc', { form: npc({ name: ' ' }) })).rejects.toThrow('Give it a name');
    await expect(saveWorld(SLUG, 'npc', { form: npc({ foundAt: 'nowhere' }) })).rejects.toThrow('No such place: nowhere');
    await expect(saveWorld(SLUG, 'faction', { form: faction({ seat: 'nowhere' }) })).rejects.toThrow('No such place: nowhere');
    await expect(saveWorld(SLUG, 'npc', { form: npc({ secret: 'x'.repeat(5001) }) })).rejects.toThrow('up to 5000 characters');
    await expect(saveWorld(SLUG, 'npc', { form: { name: 'Odile' } })).rejects.toThrow('Fill in');
  });

  it('opens a VDM-made NPC and saves it without losing its lines added in play', async () => {
    await writeEntityPart(SLUG, 'npc', 'old-tam', 'profile', '# Old Tam\n\n**Role:** Fisher | **Race:** Elf | **Gender:** Male | **Occupation:** Fisher\n\n**Personality:** Quiet\n**Motivation:** Fish\n**Secret:** None\n**Faction:** Independent\n**Posted a missive:** "Lost net"\n');
    const got = (await readWorld(SLUG, 'npc', 'old-tam'))!;
    await saveWorld(SLUG, 'npc', { slug: 'old-tam', form: got.form });
    expect(await readEntity(SLUG, 'npc', 'old-tam', ['profile'])).toContain('**Posted a missive:** "Lost net"');
  });
});

describe('deleting', () => {
  it('refuses while something links to it, and says what', async () => {
    await saveWorld(SLUG, 'location', { form: place() });
    await saveWorld(SLUG, 'npc', { form: npc({ foundAt: 'the-low-ferry' }) });
    await expect(deleteWorld(SLUG, 'location', 'the-low-ferry')).rejects.toThrow('Still linked from: Odile Varn');
    await upsertQuests(SLUG, [{ id: 'q1', name: 'Cross the river', description: 'x', status: 'open', log: [], addedAt: '2026-12-04', relatedNpc: 'odile-varn' }]);
    await expect(deleteWorld(SLUG, 'npc', 'odile-varn')).rejects.toThrow('Still linked from: quest Cross the river');
  });

  it("refuses a faction an NPC belongs to", async () => {
    await saveWorld(SLUG, 'faction', { form: faction() });
    await saveWorld(SLUG, 'npc', { form: npc({ faction: 'The Rope Guild' }) });
    await expect(deleteWorld(SLUG, 'faction', 'the-rope-guild')).rejects.toThrow('Still linked from: Odile Varn');
  });

  it("deletes an NPC from their place's People here along with them, and the whole entity", async () => {
    await saveWorld(SLUG, 'location', { form: place() });
    await saveWorld(SLUG, 'npc', { form: npc({ foundAt: 'the-low-ferry' }), notes: 'x' });
    await deleteWorld(SLUG, 'npc', 'odile-varn');
    expect(await readWorld(SLUG, 'npc', 'odile-varn')).toBeNull();
    expect(await listWorld(SLUG, 'npc')).toEqual([]);
    expect((await readWorld(SLUG, 'location', 'the-low-ferry'))!.form).toMatchObject({ people: [] });
  });
});

describe('lore', () => {
  it("writes one of world.md's sections, in order, leaving the others", async () => {
    await writeLore(SLUG, 'History', 'The river rose.');
    await writeLore(SLUG, 'Overview', 'A wet land.');
    expect(await readLore(SLUG)).toMatchObject({ Overview: 'A wet land.', History: 'The river rose.', Hooks: '' });
    const md = (await readCampaignFile(SLUG, 'world.md'))!;
    expect(md.indexOf('## Overview')).toBeLessThan(md.indexOf('## History'));
    await writeLore(SLUG, 'Overview', 'A drowned land.');
    expect(await readLore(SLUG)).toMatchObject({ Overview: 'A drowned land.', History: 'The river rose.' });
  });

  it('keeps sections it has no tab for', async () => {
    const { writeCampaignFile } = await import('@/storage.ts');
    await writeCampaignFile(SLUG, 'world.md', '# Mourne\n\n## Overview\nOld.\n\n## Calendar\nTwelve moons.\n');
    await writeLore(SLUG, 'Overview', 'New.');
    const md = (await readCampaignFile(SLUG, 'world.md'))!;
    expect(md).toContain('## Calendar\nTwelve moons.');
    expect(md).toContain('## Overview\nNew.');
    expect(md.startsWith('# Mourne')).toBe(true);
  });

  it('refuses a section it does not know', async () => {
    await expect(writeLore(SLUG, 'Secrets' as never, 'x')).rejects.toThrow('No such lore section');
  });
});
