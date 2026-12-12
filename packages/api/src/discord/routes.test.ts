// The Discord bot's link to a game (docs/CO-GM.md "Discord bot"): the game's owner makes a bot key, the bot (running on
// the owner's own machine) proves itself with it to read the seats, save who is who on the call and see the session.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, DISCORD_GM, GM_SENDER } from 'shared';
import { deleteCampaign, readCampaignFile, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { character } from '@/spells/fixture.ts';
import { activeSessions } from '@/state.ts';
import { discordRouter } from '@/discord/routes.ts';
import { waitForVoice } from '@/discord/voiceWait.ts';

const FULL = '__test-discord-full__';
const CO_GM = '__test-discord-cogm__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', discordRouter);
  return app;
};
const host = () => request(appFrom('127.0.0.1')); // the owner, on desktop
const away = () => request(appFrom('192.168.1.40')); // the bot may run anywhere: it has only its key

beforeAll(async () => {
  for (const [slug, mode] of [[FULL, undefined], [CO_GM, 'co-gm']] as const) {
    await deleteCampaign(slug).catch(() => {});
    await writeWorldMeta(slug, { id: slug, name: slug, campaignDir: slug, type: 'campaign', ...(mode ? { mode, gm: { ai: AI_GROUPS_OFF, vdmTagged: false } } : {}) });
    await writeCharacter(slug, 'fixture-aria', character('Aria') as never);
  }
});
afterAll(async () => {
  activeSessions.delete(FULL);
  for (const s of [FULL, CO_GM]) await deleteCampaign(s).catch(() => {});
});

const keyFor = async (slug: string) => (await host().post(`/api/campaigns/${slug}/discord/key`)).body.key as string;

describe('the bot key', () => {
  it('is made by the game owner only, in full-AI and co-GM games', async () => {
    expect((await away().post(`/api/campaigns/${FULL}/discord/key`)).status).toBe(403);
    for (const slug of [FULL, CO_GM]) expect(await keyFor(slug)).toMatch(/^[\w-]{40,}$/);
  });

  it('is stored only as a hash', async () => {
    const key = await keyFor(FULL);
    expect(await readCampaignFile(FULL, 'discord.json')).not.toContain(key);
  });

  it('tells the owner a bot is linked', async () => {
    await keyFor(CO_GM);
    expect((await host().get(`/api/campaigns/${CO_GM}/discord`)).body).toEqual({ linked: true });
    expect((await away().get(`/api/campaigns/${CO_GM}/discord`)).status).toBe(403);
  });

  it('stops working once rotated', async () => {
    const old = await keyFor(FULL);
    await keyFor(FULL);
    expect((await away().get(`/api/campaigns/${FULL}/discord/roster`).set('x-bot-key', old)).status).toBe(401);
  });
});

describe('what the bot may do with its key', () => {
  it('reads the seats: the GM, then each hero', async () => {
    const key = await keyFor(FULL);
    expect((await away().get(`/api/campaigns/${FULL}/discord/roster`)).status).toBe(401);
    const res = await away().get(`/api/campaigns/${FULL}/discord/roster`).set('x-bot-key', key);
    expect(res.body).toEqual([{ id: DISCORD_GM, name: GM_SENDER }, { id: 'fixture-aria', name: 'Aria' }]);
  });

  it("saves and reads who is who, refusing a seat that isn't in the game", async () => {
    const key = await keyFor(FULL);
    const mapping = { channelId: '42', speakers: { '1001': DISCORD_GM, '1002': 'fixture-aria' } };
    expect((await away().put(`/api/campaigns/${FULL}/discord/mapping`).set('x-bot-key', key).send(mapping)).status).toBe(200);
    expect((await away().get(`/api/campaigns/${FULL}/discord/mapping`).set('x-bot-key', key)).body).toEqual(mapping);
    const bad = { speakers: { '1003': 'nobody' } };
    expect((await away().put(`/api/campaigns/${FULL}/discord/mapping`).set('x-bot-key', key).send(bad)).status).toBe(400);
  });

  it('keeps the mapping when the key is rotated', async () => {
    const key = await keyFor(FULL);
    await away().put(`/api/campaigns/${FULL}/discord/mapping`).set('x-bot-key', key).send({ speakers: { '1001': DISCORD_GM } });
    const next = await keyFor(FULL);
    expect((await away().get(`/api/campaigns/${FULL}/discord/mapping`).set('x-bot-key', next)).body.speakers).toEqual({ '1001': DISCORD_GM });
  });

  it('sees whether a session is running', async () => {
    const key = await keyFor(FULL);
    expect((await away().get(`/api/campaigns/${FULL}/discord/session`).set('x-bot-key', key)).body).toEqual({ active: false });
    activeSessions.set(FULL, 's-1');
    expect((await away().get(`/api/campaigns/${FULL}/discord/session`).set('x-bot-key', key)).body).toEqual({ active: true, sessionId: 's-1' });
    activeSessions.delete(FULL);
  });
});

describe('recording a session and handing in its transcript', () => {
  it('marks the running session recorded, and only that one', async () => {
    const key = await keyFor(FULL);
    activeSessions.set(FULL, 's-9');
    expect((await away().post(`/api/campaigns/${FULL}/discord/recording`).set('x-bot-key', key).send({ sessionId: 's-8' })).status).toBe(409);
    expect((await away().post(`/api/campaigns/${FULL}/discord/recording`).set('x-bot-key', key).send({ sessionId: 's-9' })).status).toBe(200);
    activeSessions.delete(FULL);
    const waiting = waitForVoice(FULL);
    const lines = [{ who: 'Aria', text: 'I open the door.', at: 5 }, { who: 'Somebody Else', text: 'pizza?', at: 6 }, { who: GM_SENDER, text: 'It creaks.', at: 7 }];
    expect((await away().post(`/api/campaigns/${FULL}/discord/transcript`).send({ sessionId: 's-9', lines })).status).toBe(401);
    expect((await away().post(`/api/campaigns/${FULL}/discord/transcript`).set('x-bot-key', key).send({ sessionId: 's-9', lines })).status).toBe(200);
    // A line under a name that isn't a seat in the game is dropped.
    await expect(waiting).resolves.toEqual([lines[0], lines[2]]);
  });

  it('refuses a transcript nobody is waiting for', async () => {
    const key = await keyFor(FULL);
    expect((await away().post(`/api/campaigns/${FULL}/discord/transcript`).set('x-bot-key', key).send({ sessionId: 's-0', lines: [] })).status).toBe(409);
  });

  it('refuses a malformed transcript', async () => {
    const key = await keyFor(FULL);
    expect((await away().post(`/api/campaigns/${FULL}/discord/transcript`).set('x-bot-key', key).send({ sessionId: 's-0', lines: 'nope' })).status).toBe(400);
  });
});
