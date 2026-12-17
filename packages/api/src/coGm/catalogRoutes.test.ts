// The GM's catalog of plot hooks and puzzles (docs/CO-GM.md, chunk 5a): the admin pool's own routes — the same
// normalizing model call, the same shape — over the game's own copy, so the shared pool is never touched. The call
// follows the game's switches: World Building for hooks, Dungeons for puzzles. Only the GM.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type AiGroup } from 'shared';
import { deleteCampaign, readCampaignFile, readPlotHooks, readPuzzleTemplates, writeWorldMeta } from '@/storage.ts';

vi.mock('@/plotHookPool.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('@/plotHookPool.ts')>()),
  normalizePlotHook: async (raw: string) => ({ title: raw.split('.')[0], tags: ['mystery'], structuralRequirements: [], beats: [] }),
}));
vi.mock('@/dungeon/puzzlePool.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('@/dungeon/puzzlePool.ts')>()),
  normalizePuzzle: async (raw: string) => ({ title: raw.split('.')[0], builderRole: 'a maker', difficulty: 'easy', layers: [] }),
}));
const { gmRouter } = await import('@/coGm/gmRoutes.ts');

const SLUG = '__test-gm-catalog__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const gm = () => request(appFrom('127.0.0.1'));
const switches = (on: AiGroup[]) => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...Object.fromEntries(on.map(g => [g, true])) }, vdmTagged: false } });

beforeEach(() => deleteCampaign(SLUG).catch(() => {}));
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('the plot hook catalog', () => {
  const url = (rest = '') => `/api/campaigns/${SLUG}/gm/plot-hooks${rest}`;

  it("writes, rewrites and deletes the game's own hooks, never the shared pool", async () => {
    await switches(['world']);
    const shared = await readPlotHooks();
    const made = await gm().post(url()).send({ rawText: 'The Drowned Bell. A bell rings under the lake.' });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ title: 'The Drowned Bell', tags: ['mystery'], usedIn: [] });
    const list = (await gm().get(url('?page=1&pageSize=200'))).body as { items: { id: string }[]; total: number };
    expect(list.items[0]!.id).toBe(made.body.id); // newest first, the shared ones after it
    expect(list.total).toBe(shared.length + 1);

    const again = await gm().put(url(`/${made.body.id}`)).send({ rawText: 'The Silent Bell. It stopped.' });
    expect(again.body).toMatchObject({ id: made.body.id, title: 'The Silent Bell', createdAt: made.body.createdAt });
    expect((await gm().delete(url(`/${made.body.id}`))).status).toBe(200);
    const own = JSON.parse((await readCampaignFile(SLUG, 'plot-hooks.json'))!) as { id: string }[];
    expect(own.map(h => h.id)).not.toContain(made.body.id);
    expect(await readPlotHooks()).toEqual(shared);
  });

  it('refuses with World Building off, an empty hook, a missing one, and anyone but the GM', async () => {
    await switches([]);
    const off = await gm().post(url()).send({ rawText: 'A hook.' });
    expect(off.status).toBe(400);
    expect(off.body.error).toBe('AI is off for Quests and Plot Hooks in this game');
    expect(await readCampaignFile(SLUG, 'plot-hooks.json')).toBeNull();
    await switches(['world']);
    expect((await gm().post(url()).send({ rawText: ' ' })).status).toBe(400);
    expect((await gm().put(url('/nope')).send({ rawText: 'A hook.' })).status).toBe(404);
    expect((await request(appFrom('192.168.1.40')).get(url())).status).toBe(403);
  });
});

describe('the puzzle catalog', () => {
  const url = (rest = '') => `/api/campaigns/${SLUG}/gm/puzzle-templates${rest}`;

  it("writes the game's own puzzles under the Dungeons switch, never the shared pool", async () => {
    await switches([]);
    expect((await gm().post(url()).send({ rawText: 'The Brewer. Mix it right.' })).body.error).toBe('AI is off for Puzzles in this game');
    await switches(['dungeons']);
    const shared = await readPuzzleTemplates();
    const made = await gm().post(url()).send({ rawText: 'The Brewer. Mix it right.' });
    expect(made.body).toMatchObject({ title: 'The Brewer', builderRole: 'a maker', usedIn: [] });
    expect((await gm().get(url('?page=1&pageSize=200'))).body.items[0].id).toBe(made.body.id);
    expect((await gm().put(url(`/${made.body.id}`)).send({ rawText: 'The Vintner. Pour.' })).body.title).toBe('The Vintner');
    expect((await gm().delete(url(`/${made.body.id}`))).status).toBe(200);
    expect(await readPuzzleTemplates()).toEqual(shared);
  });
});
