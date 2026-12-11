// The world editors' AI helpers (docs/CO-GM.md, chunk 3): a whole entry from the GM's idea, the open entry's empty
// fields, or a faction's people — behind the game's World Building switch, and always the GM's to save. The model is
// the test stub.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type GmFactionForm, type GmNpcForm, type WorldMeta } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { saveWorld, writeLore } from '@/coGm/worldEntities.ts';
import { writeWorldPart } from '@/coGm/worldAi.ts';

const SLUG = '__test-gm-world-ai__';
const meta = (on: boolean): WorldMeta => ({ id: SLUG, name: 'The Fens', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, world: on }, vdmTagged: false } }) as WorldMeta;
const blankNpc: GmNpcForm = { name: '', role: '', race: '', gender: '', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' };
const guild: GmFactionForm = { name: 'The Rope Guild', description: 'Ferry keepers.', region: '', seat: '', goals: 'Own every crossing.', methods: 'Tolls.', extra: '' };
const PERSON = { name: 'Hale Morrow', role: 'Toll collector', race: 'Dwarf', gender: 'Male', occupation: 'Clerk', foundAt: 'the-low-ferry', personality: 'Blunt.', motivation: 'Pay a debt.', secret: 'Skims the tolls.', faction: 'The Rope Guild' };
let prompts: string[] = [];
const reply = (text: string) => vi.spyOn(stubAdapter, 'stream').mockImplementation(async (p: string) => { prompts.push(p); return text; });

beforeAll(async () => {
  await writeWorldMeta(SLUG, meta(true));
  await saveWorld(SLUG, 'location', { form: { name: 'The Low Ferry', description: 'A barge.', kind: 'dock', in: '', people: [], dmNotes: '' } });
  await saveWorld(SLUG, 'faction', { form: guild });
  await writeLore(SLUG, 'Overview', 'A drowned country of reed towns.');
});
afterEach(async () => { vi.restoreAllMocks(); prompts = []; await writeWorldMeta(SLUG, meta(true)); });
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('behind the World Building switch', () => {
  it('refuses with it off, and calls no model', async () => {
    await writeWorldMeta(SLUG, meta(false));
    const spy = reply('{}');
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: 'a toll collector' })).rejects.toThrow('AI is off for World Building in this game');
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('a whole entry', () => {
  it("writes one from the GM's idea, with the world and its places in the prompt and the idea last", async () => {
    reply(JSON.stringify(PERSON));
    const { forms } = await writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: 'a toll collector who cheats' });
    expect(forms).toEqual([{ ...blankNpc, ...PERSON }]);
    expect(prompts[0]).toContain('A drowned country of reed towns.');
    expect(prompts[0]).toContain('the-low-ferry');
    expect(prompts[0]).toContain('The Rope Guild');
    expect(prompts[0]!.trimEnd().endsWith('a toll collector who cheats')).toBe(true);
  });

  it("drops a place that doesn't exist rather than invent a link", async () => {
    reply(JSON.stringify({ ...PERSON, foundAt: 'atlantis' }));
    expect((await writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: 'x' })).forms[0]).toMatchObject({ foundAt: '' });
  });

  it('needs an idea, under 1000 characters, and a known kind and part', async () => {
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: '' })).rejects.toThrow('Describe it');
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: 'x'.repeat(1001) })).rejects.toThrow('Describe it');
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'poem', idea: 'x' })).rejects.toThrow('Pick what to write');
  });

  it('says so when the model gives nothing usable', async () => {
    reply('no json here');
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'whole', idea: 'x' })).rejects.toThrow('The AI gave nothing usable. Try again');
  });
});

describe('filling the empty fields', () => {
  it("keeps every field the GM wrote", async () => {
    reply(JSON.stringify({ ...PERSON, name: 'Someone Else', secret: 'Another secret' }));
    const mine = { ...blankNpc, name: 'Odile Varn', secret: 'Smuggles letters.' };
    const { forms } = await writeWorldPart(SLUG, { kind: 'npc', part: 'fill', form: mine });
    expect(forms[0]).toMatchObject({ name: 'Odile Varn', secret: 'Smuggles letters.', role: 'Toll collector', race: 'Dwarf' });
    expect(prompts[0]).toContain('Odile Varn');
  });
});

describe("a faction's people", () => {
  it('writes three of its members, unsaved', async () => {
    reply(JSON.stringify({ npcs: [PERSON, { ...PERSON, name: 'Bry Tallow' }, { ...PERSON, name: 'Ness Ock', faction: 'Someone else' }] }));
    const { forms } = await writeWorldPart(SLUG, { kind: 'faction', part: 'factionNpcs', form: guild });
    expect(forms).toHaveLength(3);
    for (const f of forms as GmNpcForm[]) expect(f.faction).toBe('The Rope Guild');
    expect(prompts[0]).toContain('Own every crossing.');
  });

  it('only for a faction', async () => {
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'factionNpcs', form: blankNpc })).rejects.toThrow('Pick a faction');
  });
});

describe('one field again', () => {
  it('writes only that field, keeping the rest as the GM has it', async () => {
    reply(JSON.stringify({ secret: 'Owes the guild a life.', name: 'Someone Else' }));
    const mine = { ...blankNpc, name: 'Odile Varn', secret: 'Smuggles letters.', role: 'Ferry keeper' };
    const { forms } = await writeWorldPart(SLUG, { kind: 'npc', part: 'field', field: 'secret', form: mine });
    expect(forms).toEqual([{ ...mine, secret: 'Owes the guild a life.' }]);
    expect(prompts[0]).toContain('"secret"');
    expect(prompts[0]).toContain('Smuggles letters.');
  });

  it('needs a field of that kind, and a real place for a place link', async () => {
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'field', field: 'goals', form: blankNpc })).rejects.toThrow('Pick a field');
    reply(JSON.stringify({ foundAt: 'atlantis' }));
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'field', field: 'foundAt', form: { ...blankNpc, name: 'Odile' } })).rejects.toThrow('The AI gave nothing usable');
  });
});

describe('a group of people', () => {
  it("writes three from the GM's idea, unsaved, in no faction but their own", async () => {
    reply(JSON.stringify({ npcs: [PERSON, { ...PERSON, name: 'Bry Tallow', faction: 'Independent' }, { ...PERSON, name: 'Ness Ock' }] }));
    const { forms } = await writeWorldPart(SLUG, { kind: 'npc', part: 'people', idea: 'the night shift at the docks' });
    expect((forms as GmNpcForm[]).map(f => [f.name, f.faction])).toEqual([['Hale Morrow', 'The Rope Guild'], ['Bry Tallow', 'Independent'], ['Ness Ock', 'The Rope Guild']]);
    expect(prompts[0]!.trimEnd().endsWith('the night shift at the docks')).toBe(true);
  });

  it('needs an idea, and only as people', async () => {
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'people', idea: '' })).rejects.toThrow('Describe it');
    await expect(writeWorldPart(SLUG, { kind: 'faction', part: 'people', idea: 'x' })).rejects.toThrow('People are written as NPCs');
  });
});

describe('a rival faction', () => {
  it("writes a new faction against the open one, from it, not filled into it", async () => {
    const RIVAL = { name: 'The Bridge Builders', description: 'Engineers.', goals: 'Bridge every river.', methods: 'Petitions.', region: '', seat: '' };
    reply(JSON.stringify(RIVAL));
    const { forms } = await writeWorldPart(SLUG, { kind: 'faction', part: 'rival', form: guild });
    expect(forms).toEqual([{ ...RIVAL, extra: '' }]);
    expect(prompts[0]).toContain('stands against');
    expect(prompts[0]).toContain('Own every crossing.');
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'rival', form: blankNpc })).rejects.toThrow('Pick a faction');
  });
});

describe("a place's places (the world map, chunk 4a)", () => {
  const ferry = { name: 'The Low Ferry', description: 'A barge.', kind: 'dock', in: '', people: [], dmNotes: '' };
  const SPOT = { name: 'Reedmouth', description: 'Stilt houses over the water.', kind: 'village', in: '', dmNotes: 'The well is poisoned.' };

  it('writes three places inside a saved place, unsaved, each set inside it', async () => {
    reply(JSON.stringify({ places: [SPOT, { ...SPOT, name: 'Gull Rock' }, { ...SPOT, name: 'Tallow Stair' }, { ...SPOT, name: 'One Too Many' }] }));
    const { forms } = await writeWorldPart(SLUG, { kind: 'location', part: 'places', slug: 'the-low-ferry', form: ferry, idea: 'fishing villages' });
    expect(forms.map(f => f.name)).toEqual(['Reedmouth', 'Gull Rock', 'Tallow Stair']);
    for (const f of forms) expect((f as typeof ferry).in).toBe('the-low-ferry');
    expect(prompts[0]).toContain('A barge.');
    expect(prompts[0]).toContain('fishing villages');
  });

  it('only inside a saved place', async () => {
    await expect(writeWorldPart(SLUG, { kind: 'npc', part: 'places', slug: 'the-low-ferry', form: blankNpc })).rejects.toThrow('Pick a place to fill');
    await expect(writeWorldPart(SLUG, { kind: 'location', part: 'places', slug: 'nowhere', form: ferry })).rejects.toThrow('Pick a place to fill');
  });
});

describe('over HTTP', () => {
  it('POST /gm/world/ai, the GM only', async () => {
    reply(JSON.stringify(PERSON));
    const app = (from: string) => {
      const a = express();
      a.use(express.json());
      a.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
      a.use('/api/campaigns', gmRouter);
      return a;
    };
    const ok = await request(app('127.0.0.1')).post(`/api/campaigns/${SLUG}/gm/world/ai`).send({ kind: 'npc', part: 'whole', idea: 'x' });
    expect(ok.status).toBe(200);
    expect(ok.body.forms[0].name).toBe('Hale Morrow');
    expect((await request(app('192.168.1.40')).post(`/api/campaigns/${SLUG}/gm/world/ai`).send({ kind: 'npc', part: 'whole', idea: 'x' })).status).toBe(403);
  });
});
