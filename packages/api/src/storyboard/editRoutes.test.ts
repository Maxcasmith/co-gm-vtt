// The storyboard builder's routes (docs/CO-GM.md, chunk 5b): a board is read and saved in the files it always lived in
// (party/<id>/storyboard.json, scenario-storyboard.json), its pictures uploaded beside the drawn ones. A player edits
// only their own hero's board, in any game; a co-GM game's GM edits every board, the game's opening one included; a
// full-AI game's opening board isn't anyone's to edit.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type StoryboardFilm } from 'shared';
import { deleteCampaign, getCharacterStoryboard, getScenarioStoryboard, writeCharacter, writeCharacterImage, writeWorldMeta } from '@/storage.ts';
import { getMediaStore } from '@/storage/index.ts';
import { issueToken } from '@/characterAuth.ts';
import { character } from '@/spells/fixture.ts';
import { setStoryboardProgress } from '@/storyboard/progress.ts';
import { boardRouter } from '@/storyboard/editRoutes.ts';

const CO_GM = '__test-boards-cogm__';
const FULL = '__test-boards-full__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '12mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', boardRouter);
  return app;
};
const host = () => request(appFrom('127.0.0.1')); // the GM, on desktop
const away = () => request(appFrom('192.168.1.40')); // a player's machine
let ariaToken = ''; // the full-AI game's: written last
let bexToken = '';

const film = (url?: string): StoryboardFilm => ({
  version: 2, kind: 'character', speaker: 'Aria',
  assets: [{ id: 'harbour', role: 'plate', canvas: 'landscape', transparent: false, prompt: 'a grey harbour', ...(url ? { url } : {}) }],
  shots: [{
    id: 's1', beat: 'she leaves', canvas: 'landscape', lines: ['I left at dawn.'],
    camera: { from: { x: 50, y: 50, zoom: 100 }, to: { x: 55, y: 50, zoom: 120 }, easing: 'ease-in-out' },
    layers: [{ asset: 'harbour', depth: 1 }], grade: { from: 'cold' }, effects: [{ kind: 'fog', strength: 'light' }],
    holdMs: 800, transition: { effect: 'dissolve', ms: 600 },
  }],
});
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

beforeAll(async () => {
  for (const [slug, mode] of [[CO_GM, 'co-gm'], [FULL, undefined]] as const) {
    await deleteCampaign(slug).catch(() => {});
    await writeWorldMeta(slug, { id: slug, name: slug, campaignDir: slug, type: 'campaign', ...(mode ? { mode, gm: { ai: AI_GROUPS_OFF, vdmTagged: false } } : {}) });
    for (const n of ['Aria', 'Bex']) {
      const c = character(n);
      const { token, fields } = issueToken(c, 'pw');
      await writeCharacter(slug, c.id, { ...c, ...fields, ...(n === 'Bex' ? { portraitPath: 'party/fixture-bex/portrait.png' } : {}) });
      if (n === 'Aria') ariaToken = token; else bexToken = token;
    }
  }
});
afterAll(async () => { for (const s of [CO_GM, FULL]) await deleteCampaign(s).catch(() => {}); });

describe("a hero's board", () => {
  const url = (slug: string, rest = '') => `/api/campaigns/${slug}/boards/fixture-aria${rest}`;

  it('is saved by its own player in a full-AI game, in the file it always lived in', async () => {
    const saved = await away().put(url(FULL)).set('x-character-token', ariaToken).send({ film: film() });
    expect(saved.status).toBe(200);
    expect((await getCharacterStoryboard(FULL, 'fixture-aria'))?.film).toEqual(film());
    expect((await away().get(url(FULL)).set('x-character-token', ariaToken)).body.film).toEqual(film());
  });

  it("is no one else's: another player, or a full-AI game's host", async () => {
    expect((await away().put(url(FULL)).set('x-character-token', bexToken).send({ film: film() })).status).toBe(403);
    expect((await host().put(url(FULL)).send({ film: film() })).status).toBe(403);
  });

  it("is the co-GM's too", async () => {
    expect((await host().put(url(CO_GM)).send({ film: film() })).status).toBe(200);
    expect((await getCharacterStoryboard(CO_GM, 'fixture-aria'))?.film?.shots).toHaveLength(1);
  });

  it('takes an uploaded picture beside the drawn ones, and a film using it', async () => {
    const up = await away().post(url(FULL, '/pictures')).set('x-character-token', ariaToken).send({ base64image: PNG.toString('base64') });
    expect(up.status).toBe(200);
    const pic = up.body.url as string;
    expect(pic).toMatch(/^\/api\/campaigns\/__test-boards-full__\/party\/fixture-aria\/storyboard-asset\/storyboard-up-[a-z0-9-]+\.png$/);
    expect(await getMediaStore().get(`campaigns/${FULL}/party/fixture-aria/${pic.split('/').pop()}`)).not.toBeNull();
    expect((await away().put(url(FULL)).set('x-character-token', ariaToken).send({ film: film(pic) })).status).toBe(200);
  });

  it("refuses a film that isn't one, a picture from elsewhere, and a file that isn't a picture", async () => {
    const put = (body: unknown) => away().put(url(FULL)).set('x-character-token', ariaToken).send(body);
    expect((await put({ film: { ...film(), shots: [{ id: 's1' }] } })).status).toBe(400);
    expect((await put({ film: film('https://elsewhere.example/a.png') })).status).toBe(400);
    expect((await put({ film: film(`/api/campaigns/${FULL}/party/fixture-bex/storyboard-asset/storyboard-x.png`) })).status).toBe(400);
    const layerless = film(); layerless.shots[0]!.layers = [{ asset: 'nope', depth: 1 }];
    expect((await put({ film: layerless })).status).toBe(400);
    expect((await away().post(url(FULL, '/pictures')).set('x-character-token', ariaToken).send({ base64image: Buffer.from('hello').toString('base64') })).status).toBe(400);
  });

  it('waits while the board is still being made', async () => {
    await setStoryboardProgress(CO_GM, 'fixture-bex', 0.5);
    const res = await host().put(`/api/campaigns/${CO_GM}/boards/fixture-bex`).send({ film: film() });
    expect(res.status).toBe(409);
  });
});

describe("the game's opening board", () => {
  it("is the co-GM's alone, saved as the scenario board", async () => {
    const url = `/api/campaigns/${CO_GM}/boards/game`;
    expect((await away().put(url).set('x-character-token', ariaToken).send({ film: { ...film(), kind: 'campaign' } })).status).toBe(403);
    expect((await host().put(url).send({ film: { ...film(), kind: 'campaign' } })).status).toBe(200);
    expect((await getScenarioStoryboard(CO_GM))?.film?.kind).toBe('campaign');
    const up = await host().post(`${url}/pictures`).send({ base64image: PNG.toString('base64') });
    expect(up.body.url).toMatch(/^\/api\/campaigns\/__test-boards-cogm__\/scenario-storyboard-asset\/storyboard-up-/);
  });

  it("isn't anyone's to edit in a full-AI game", async () => {
    expect((await host().put(`/api/campaigns/${FULL}/boards/game`).send({ film: film() })).status).toBe(403);
  });

  it("lists every board for the GM with how far it has got, and refuses the list to anyone else", async () => {
    // Both saved boards show a picture that isn't drawn yet: drafts. Bex has nothing saved.
    const list = await host().get(`/api/campaigns/${CO_GM}/boards`);
    expect(list.body).toEqual([
      { who: 'game', name: 'Opening', made: true, status: 'draft', portrait: false, music: null },
      { who: 'fixture-aria', name: 'Aria', made: true, status: 'draft', portrait: false, music: null },
      { who: 'fixture-bex', name: 'Bex', made: false, status: 'none', portrait: true, music: null },
    ]);
    expect((await away().get(`/api/campaigns/${CO_GM}/boards`)).status).toBe(403);
  });
});

describe('an old slideshow board', () => {
  const slide = (hero: string, n: number) => `/api/campaigns/${FULL}/party/${hero}/storyboard/${n}`;
  const fromSlides = (url: string): StoryboardFilm => ({ ...film(), assets: [{ ...film().assets[0]!, url }] });

  it('keeps its slides when a film made from them is saved, and takes only its own slides', async () => {
    const slides = [{ url: slide('fixture-bex', 1), caption: 'My sister coughed into the basin.' }];
    await writeCharacterImage(FULL, 'fixture-bex', 'storyboard.json', Buffer.from(JSON.stringify({ characterId: 'fixture-bex', slides, generatedAt: 'then' })));
    const put = (url: string) => away().put(`/api/campaigns/${FULL}/boards/fixture-bex`).set('x-character-token', bexToken).send({ film: fromSlides(url) });
    expect((await put(slide('fixture-aria', 1))).status).toBe(400);
    expect((await put(slide('fixture-bex', 9))).status).toBe(400);
    expect((await put(slide('fixture-bex', 1))).status).toBe(200);
    const saved = await getCharacterStoryboard(FULL, 'fixture-bex');
    expect(saved?.slides).toEqual(slides);
    expect(saved?.film?.assets[0]?.url).toBe(slide('fixture-bex', 1));
    expect(saved?.generatedAt).toBe('then');
  });
});
