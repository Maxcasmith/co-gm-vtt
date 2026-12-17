// The GM's folder tree (docs/CO-GM.md, Folders): gm-folders.json files the game's items under folders — labels only.
import { afterEach, describe, expect, it } from 'vitest';
import type { GmFactionForm, GmNpcForm, GmPlaceForm } from 'shared';
import { deleteCampaign, newQuest, upsertQuests, writeCampaignFile } from '@/storage.ts';
import { readCampaignFile } from '@/storageWorld.ts';
import { deleteWorld, saveWorld } from '@/coGm/worldEntities.ts';
import { editFolders, listTree } from '@/coGm/gmFolders.ts';

const SLUG = '__test-gm-folders__';
const npc = (name: string): GmNpcForm => ({ name, role: '', race: 'Human', gender: 'Female', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' });
const guild: GmFactionForm = { name: 'The Rope Guild', description: '', region: '', seat: '', goals: '', methods: '', extra: '' };
const place = (name: string, inside = ''): GmPlaceForm => ({ name, description: '', kind: '', in: inside, people: [], dmNotes: '' });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);
const KINDS = ['Encounters', 'Factions', 'NPCs', 'Nemeses', 'Points of Interest', 'Quests', 'Scenes', 'Sessions', 'Settlements'];
const folderOf = async (key: string) => (await listTree(SLUG)).items.find(i => i.key === key)?.folder;

afterEach(async () => { await deleteCampaign(SLUG); });

describe('the tree', () => {
  it("starts with a folder per kind, each item in its kind's until filed; points of interest, but never what is inside one", async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    await saveWorld(SLUG, 'faction', { form: guild });
    await saveWorld(SLUG, 'location', { form: place('The Low Ferry') });
    await saveWorld(SLUG, 'location', { form: place('Ferry Loft', 'the-low-ferry') });
    const tree = await listTree(SLUG);
    expect(tree.folders).toEqual(KINDS);
    expect(tree.items.map(i => [i.key, i.name, i.folder])).toEqual(expect.arrayContaining([
      ['npc/odile-varn', 'Odile Varn', 'NPCs'], ['faction/the-rope-guild', 'The Rope Guild', 'Factions'],
      ['poi/the-low-ferry', 'The Low Ferry', 'Points of Interest'], ['poi/ferry-loft', 'Ferry Loft', 'Points of Interest'],
    ]));
  });

  it("lists play's records, and gives a game from before them their folders without moving or remaking any other", async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    await upsertQuests(SLUG, [newQuest({ id: 'q-ledger', name: 'The Missing Ledger', description: '', status: 'open', log: [], addedAt: '2026-12-14' })]);
    await writeCampaignFile(SLUG, 'sessions/2026-12-14-001.json', '[]');
    // Made before the records were listed: its NPCs folder renamed, its Scenes folder deleted.
    await writeCampaignFile(SLUG, 'gm-folders.json', JSON.stringify({
      folders: ['Cast', 'Factions', 'Settlements', 'Points of Interest', 'Encounters'], placed: {},
      defaults: { npc: 'Cast', faction: 'Factions', settlement: 'Settlements', poi: 'Points of Interest', encounter: 'Encounters', scene: '' },
    }));
    const tree = await listTree(SLUG);
    expect(tree.folders).toEqual(['Cast', 'Encounters', 'Factions', 'Nemeses', 'Points of Interest', 'Quests', 'Sessions', 'Settlements']);
    expect(tree.items.map(i => [i.key, i.name, i.folder])).toEqual(expect.arrayContaining([
      ['npc/odile-varn', 'Odile Varn', 'Cast'], ['quest/q-ledger', 'The Missing Ledger', 'Quests'],
      ['session/2026-12-14-001', 'Session 2026-12-14 #1', 'Sessions'],
    ]));
    // One deleted stays deleted.
    await editFolders(SLUG, { op: 'rmdir', path: 'Sessions' });
    expect((await listTree(SLUG)).folders).not.toContain('Sessions');
  });

  it('makes folders, files items under them, renames a folder with all it holds, and never touches the entities', async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    await editFolders(SLUG, { op: 'mkdir', path: 'Act 1' });
    await editFolders(SLUG, { op: 'mkdir', path: 'Act 1/Ashford' });
    await editFolders(SLUG, { op: 'move', key: 'npc/odile-varn', to: 'Act 1/Ashford' });
    expect(await folderOf('npc/odile-varn')).toBe('Act 1/Ashford');
    const tree = await editFolders(SLUG, { op: 'rename', from: 'Act 1', to: 'Prologue' });
    expect(tree.folders.filter(f => !KINDS.includes(f))).toEqual(['Prologue', 'Prologue/Ashford']);
    expect(await folderOf('npc/odile-varn')).toBe('Prologue/Ashford');
    await editFolders(SLUG, { op: 'move', key: 'npc/odile-varn', to: '' });
    expect(await folderOf('npc/odile-varn')).toBe('');
  });

  it("follows a kind's folder as it's renamed; deleted, its items go up a level", async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    await listTree(SLUG);
    await editFolders(SLUG, { op: 'mkdir', path: 'Cast' });
    await editFolders(SLUG, { op: 'rename', from: 'NPCs', to: 'Cast/People' });
    expect(await folderOf('npc/odile-varn')).toBe('Cast/People');
    await editFolders(SLUG, { op: 'rmdir', path: 'Cast/People' });
    expect(await folderOf('npc/odile-varn')).toBe('Cast');
    await editFolders(SLUG, { op: 'rmdir', path: 'Cast' });
    expect(await folderOf('npc/odile-varn')).toBe('');
    expect((await listTree(SLUG)).folders).not.toContain('NPCs'); // not made again
  });

  it('drops a folder by handing what was inside up a level, merging a same-named folder there', async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    for (const path of ['Act 1', 'Act 1/Ashford', 'Ashford']) await editFolders(SLUG, { op: 'mkdir', path });
    await editFolders(SLUG, { op: 'move', key: 'npc/odile-varn', to: 'Act 1/Ashford' });
    const tree = await editFolders(SLUG, { op: 'rmdir', path: 'Act 1' });
    expect(tree.folders.filter(f => !KINDS.includes(f))).toEqual(['Ashford']);
    expect(await folderOf('npc/odile-varn')).toBe('Ashford');
  });

  it('forgets a deleted item, and refuses what it cannot do — saving nothing', async () => {
    await saveWorld(SLUG, 'npc', { form: npc('Odile Varn') });
    await editFolders(SLUG, { op: 'mkdir', path: 'Act 1' });
    await editFolders(SLUG, { op: 'move', key: 'npc/odile-varn', to: 'Act 1' });
    const before = await readCampaignFile(SLUG, 'gm-folders.json');
    expect(await refusal(editFolders(SLUG, { op: 'mkdir', path: 'Act 1' }))).toBe('There is a folder by that name here already');
    expect(await refusal(editFolders(SLUG, { op: 'mkdir', path: 'Nowhere/Deep' }))).toBe('No such folder');
    expect(await refusal(editFolders(SLUG, { op: 'mkdir', path: 'Act 1//x' }))).toBe('Name the folder');
    expect(await refusal(editFolders(SLUG, { op: 'mkdir', path: 'x'.repeat(81) }))).toBe("Keep a folder's name to 80 characters");
    expect(await refusal(editFolders(SLUG, { op: 'rename', from: 'Act 1', to: 'Act 1/Inner' }))).toBe("A folder can't go inside itself");
    expect(await refusal(editFolders(SLUG, { op: 'move', key: 'npc/nobody', to: 'Act 1' }))).toBe('No such item');
    expect(await refusal(editFolders(SLUG, { op: 'move', key: 'npc/odile-varn', to: 'Gone' }))).toBe('No such folder');
    expect(await refusal(editFolders(SLUG, { op: 'nope' }))).toBe("That isn't a folder change");
    expect(await readCampaignFile(SLUG, 'gm-folders.json')).toBe(before);
    await deleteWorld(SLUG, 'npc', 'odile-varn');
    expect((await listTree(SLUG)).items).toEqual([]);
  });
});
