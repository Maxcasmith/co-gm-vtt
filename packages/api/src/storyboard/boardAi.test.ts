// The storyboard builder's AI help (docs/CO-GM.md, chunk 5b): the director passes write a whole board — from the
// game's own material, as generation does, or from a brief, as Admin → Storyboards does — and the image chain draws one
// picture at a time, beside the board's others. Nothing is saved: the editor shows it, Save keeps it. Each follows
// the game's switches (Recaps for the writing, Images for the drawing).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type AiGroup, type StoryboardFilm } from 'shared';

const directed: unknown[] = [];
const film = (url?: string): StoryboardFilm => ({
  version: 2, kind: 'character', speaker: 'Aria',
  assets: [
    { id: 'harbour', role: 'plate', canvas: 'landscape', transparent: false, prompt: 'a grey harbour', ...(url ? { url } : {}) },
    { id: 'ship', role: 'subject', canvas: 'landscape', transparent: true, prompt: 'a ship', reference: 'harbour' },
  ],
  shots: [{
    id: 's1', beat: 'she leaves', canvas: 'landscape', lines: ['I left at dawn.'],
    camera: { from: { x: 50, y: 50, zoom: 100 }, to: { x: 55, y: 50, zoom: 120 }, easing: 'ease-in-out' },
    layers: [{ asset: 'harbour', depth: 1 }, { asset: 'ship', depth: 1.2 }], holdMs: 800, transition: { effect: 'dissolve', ms: 600 },
  }],
});
vi.mock('@/storyboard/pipeline.ts', () => ({ directStoryboard: async (_a: unknown, pack: unknown) => { directed.push(pack); return { film: film() }; } }));
const rendered: { only?: Set<string>; already?: Map<string, unknown> }[] = [];
vi.mock('@/storyboard/images.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('@/storyboard/images.ts')>()),
  renderFilm: async (f: StoryboardFilm, _g: unknown, t: { save: (file: string, b: Buffer) => Promise<string>; only?: Set<string>; already?: Map<string, unknown> }) => {
    rendered.push({ ...(t.only ? { only: t.only } : {}), ...(t.already ? { already: t.already } : {}) });
    const url = await t.save('storyboard-ship.png', Buffer.from('89504e470d0a1a0a', 'hex'));
    return { ...f, assets: f.assets.map(a => (t.only?.has(a.id) ? { ...a, url } : a)) };
  },
}));
vi.mock('@/providers/imageChain.ts', async importOriginal => ({ ...(await importOriginal<typeof import('@/providers/imageChain.ts')>()), imageGenerator: () => async () => Buffer.alloc(0) }));
vi.mock('@/providers/index.ts', async importOriginal => ({ ...(await importOriginal<typeof import('@/providers/index.ts')>()), imageFeatureOn: () => true }));

const { deleteCampaign, writeCharacter, writeWorldMeta, writeCharacterImage } = await import('@/storage.ts');
const { getMediaStore } = await import('@/storage/index.ts');
const { character } = await import('@/spells/fixture.ts');
const { boardRouter } = await import('@/storyboard/editRoutes.ts');

const SLUG = '__test-board-ai__';
const app = express();
app.use(express.json());
app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: '127.0.0.1', configurable: true }); next(); });
app.use('/api/campaigns', boardRouter);
const gm = () => request(app);
const switches = (on: AiGroup[]) => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...Object.fromEntries(on.map(g => [g, true])) }, vdmTagged: false } });
const base = `/api/campaigns/${SLUG}/party/fixture-aria/storyboard-asset/`;

beforeAll(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await switches([]);
  await writeCharacter(SLUG, 'fixture-aria', { ...character('Aria'), backstory: 'Aria left the harbour at dawn.' } as never);
});
beforeEach(() => { directed.length = 0; rendered.length = 0; });
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('writing a board', () => {
  it("is refused with Recaps off, and writes from the hero's own backstory with it on", async () => {
    const off = await gm().post(`/api/campaigns/${SLUG}/boards/fixture-aria/write`).send({});
    expect(off.body.error).toBe('AI is off for Storyboard Captions in this game');
    await switches(['recaps']);
    const res = await gm().post(`/api/campaigns/${SLUG}/boards/fixture-aria/write`).send({});
    expect(res.body.film.shots).toHaveLength(1);
    expect(JSON.stringify(directed[0])).toContain('Aria left the harbour at dawn.');
  });

  it("writes the game's opening board from the GM's brief", async () => {
    await switches(['recaps']);
    const res = await gm().post(`/api/campaigns/${SLUG}/boards/game/write`).send({ title: 'The Low Ferry', material: 'A ferry town on a slow river.' });
    expect(res.status).toBe(200);
    expect(directed[0]).toMatchObject({ kind: 'campaign', title: 'The Low Ferry', sections: [{ label: 'Material', text: 'A ferry town on a slow river.' }] });
    expect((await gm().post(`/api/campaigns/${SLUG}/boards/game/write`).send({})).body.error).toBe('Nothing to write this storyboard from yet: give it a brief');
  });
});

describe('drawing a picture', () => {
  it('is refused with Images off, and draws just that one with it on, keeping what is drawn already', async () => {
    await switches([]);
    expect((await gm().post(`/api/campaigns/${SLUG}/boards/fixture-aria/draw`).send({ film: film(), asset: 'ship' })).body.error).toBe('AI is off for Storyboard Pictures in this game');
    await switches(['images']);
    await writeCharacterImage(SLUG, 'fixture-aria', 'storyboard-harbour.jpg', Buffer.from('ffd8ff', 'hex'));
    const res = await gm().post(`/api/campaigns/${SLUG}/boards/fixture-aria/draw`).send({ film: film(`${base}storyboard-harbour.jpg`), asset: 'ship' });
    expect(res.status).toBe(200);
    expect(res.body.film.assets.find((a: { id: string }) => a.id === 'ship').url).toBe(`${base}storyboard-ship.png`);
    expect([...rendered[0]!.only!]).toEqual(['ship']);
    expect([...rendered[0]!.already!.keys()]).toEqual(['harbour']); // drawn from it, as its reference
    expect(await getMediaStore().get(`campaigns/${SLUG}/party/fixture-aria/storyboard-ship.png`)).not.toBeNull();
  });

  it("refuses a picture the board doesn't have", async () => {
    await switches(['images']);
    expect((await gm().post(`/api/campaigns/${SLUG}/boards/fixture-aria/draw`).send({ film: film(), asset: 'moon' })).status).toBe(400);
  });
});
