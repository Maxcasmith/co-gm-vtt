// A storyboard's music from the storyboard builder (docs/CO-GM.md, chunk 5b): the routes character creation and the
// Jukebox page already use, which a co-GM game's GM may now use too — the game's track and each hero's. Anyone else
// still needs what they needed before: the game password, or the hero's own login.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF } from 'shared';
import { deleteCampaign, getCharacter, getWorldMeta, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { character } from '@/spells/fixture.ts';
import { jukeboxRouter } from '@/routes/jukebox.ts';

const CO_GM = '__test-board-music-cogm__';
const FULL = '__test-board-music-full__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', jukeboxRouter);
  return app;
};
const host = () => request(appFrom('127.0.0.1')); // the GM, on desktop
const away = () => request(appFrom('192.168.1.40'));
const SONG = { name: 'Low Tide', ext: 'mp3', base64: Buffer.from('ID3fake').toString('base64') };

beforeAll(async () => {
  for (const [slug, mode] of [[CO_GM, 'co-gm'], [FULL, undefined]] as const) {
    await deleteCampaign(slug).catch(() => {});
    await writeWorldMeta(slug, { id: slug, name: slug, campaignDir: slug, type: 'campaign', gamePassword: 'secret', ...(mode ? { mode, gm: { ai: AI_GROUPS_OFF, vdmTagged: false } } : {}) });
    await writeCharacter(slug, 'fixture-aria', character('Aria') as never);
  }
});
afterAll(async () => { for (const s of [CO_GM, FULL]) await deleteCampaign(s).catch(() => {}); });

describe("the co-GM's storyboard music", () => {
  it("sets the game's track without the game password", async () => {
    expect((await away().post(`/api/campaigns/${CO_GM}/storyboard-music`).send(SONG)).status).toBe(401);
    expect((await host().post(`/api/campaigns/${CO_GM}/storyboard-music`).send(SONG)).status).toBe(200);
    expect((await getWorldMeta(CO_GM))?.storyboardMusic?.name).toBe('Low Tide');
    expect((await host().delete(`/api/campaigns/${CO_GM}/storyboard-music`)).body).toEqual({ music: null });
  });

  it("sets a hero's track", async () => {
    expect((await host().post(`/api/campaigns/${CO_GM}/party/fixture-aria/storyboard-music`).send(SONG)).status).toBe(200);
    expect((await getCharacter(CO_GM, 'fixture-aria'))?.storyboardMusic?.name).toBe('Low Tide');
  });

  it("isn't a full-AI game host's", async () => {
    expect((await host().post(`/api/campaigns/${FULL}/storyboard-music`).send(SONG)).status).toBe(401);
    expect((await host().post(`/api/campaigns/${FULL}/party/fixture-aria/storyboard-music`).send(SONG)).status).toBe(401);
  });
});
