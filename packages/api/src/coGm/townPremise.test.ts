// A building's premise (docs/CO-GM.md, chunk 4b): the GM rolls one on the establishment tables ("a cafe (wealthy) —
// …"), rolls again as often as they like, and accepting one makes it a place in that building, rolled as shown.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type GmPlaceForm, type Hex } from 'shared';
import { deleteCampaign, readEntity, readTownMap, readWorldMap, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { editTown } from '@/coGm/townEdit.ts';
import { premiseFor } from '@/coGm/townPremise.ts';

const SLUG = '__test-gm-town-premise__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const app = () => { const a = express(); a.use(express.json()); a.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: '127.0.0.1', configurable: true }); next(); }); a.use('/api/campaigns', gmRouter); return a; };
const roll = (building: number, n: number) => request(app()).post(`/api/campaigns/${SLUG}/gm/town/ferrytown/premise`).send({ building, n });

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Premise', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveWorld(SLUG, 'location', { form: place('Ferrytown') });
  await editWorldMap(SLUG, [{ op: 'paint', hexes: [hex(0, 0)], terrain: 'plains' }, { op: 'pin', slug: 'ferrytown', hex: hex(0, 0), kind: 'settlement' }]);
  await editTown(SLUG, 'ferrytown', [{ op: 'building', box: { x: 0, y: 0, w: 10, h: 8, a: 0 } }]);
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('a building premise', () => {
  it('rolls the same for the same try, and something else on another', async () => {
    const first = await roll(0, 0);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ type: expect.any(String), label: expect.any(String), lifestyle: expect.any(String), exterior: expect.stringMatching(/^a /) });
    expect((await roll(0, 0)).body).toEqual(first.body);
    const others = await Promise.all([1, 2, 3, 4].map(n => roll(0, n).then(r => r.body.exterior)));
    expect(others.some(e => e !== first.body.exterior)).toBe(true);
  });

  it('refuses a building that is not there', async () => {
    expect((await roll(5, 0)).body.error).toBe('No such building');
  });

  it('once accepted, is a place in that building, rolled as it was shown', async () => {
    const shown = premiseFor((await readTownMap(SLUG, 'ferrytown'))!, 0, 2);
    await editTown(SLUG, 'ferrytown', [{ op: 'premise', at: 0, n: 2 }]);
    const slug = (await readTownMap(SLUG, 'ferrytown'))!.buildings[0]!.place!;
    expect(slug).toMatch(/^ferrytown-/);
    expect((await readWorldMap(SLUG))!.locations[slug]).toMatchObject({ parent: 'ferrytown', kind: 'site' });
    const md = (await readEntity(SLUG, 'location', slug))!;
    expect(md).toContain(`**Lifestyle:** ${shown.lifestyle}`);
    expect(md).toContain(`**In:** [[ferrytown]]`);
  });
});
