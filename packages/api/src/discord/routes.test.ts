// The Discord bot's link to a game (docs/CO-GM.md "Discord bot"): the game's owner makes a bot key, the bot (running on
// the owner's own machine) proves itself with it to read the seats, save who is who on the call and see the session.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, DISCORD_GM, GM_SENDER } from 'shared';
import { deleteCampaign, readCampaignFile, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { character } from '@/spells/fixture.ts';
import { activeSessions } from '@/state.ts';
import { discordRouter } from '@/discord/routes.ts';
import { endOf, isRecorded, markStarted, readAggregated, readLines, savePart } from '@/discord/voiceStore.ts';
import { clearVoiceFallbacks } from '@/discord/voicePipeline.ts';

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
  clearVoiceFallbacks();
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

const env = process.env.NODE_ENV;
afterEach(() => { process.env.NODE_ENV = env; });

describe('recording a session: start, parts, END OF SCRIPT', () => {
  const voice = (s: string, rest: string) => `/api/campaigns/${FULL}/discord/voice/${s}/${rest}`;

  it('starts only the running session', async () => {
    const key = await keyFor(FULL);
    activeSessions.set(FULL, 's-9');
    expect((await away().post(voice('s-8', 'start')).set('x-bot-key', key)).status).toBe(409);
    expect((await away().post(voice('s-9', 'start'))).status).toBe(401);
    expect((await away().post(voice('s-9', 'start')).set('x-bot-key', key)).status).toBe(200);
    expect(await isRecorded(FULL, 's-9')).toBe(true);
    activeSessions.delete(FULL);
  });

  it('saves each part, dropping lines under a name that is no seat in the game', async () => {
    const key = await keyFor(FULL);
    activeSessions.set(FULL, 's-10');
    await away().post(voice('s-10', 'start')).set('x-bot-key', key);
    const lines = [{ who: 'Aria', text: 'I open the door.', at: 5 }, { who: 'Somebody Else', text: 'pizza?', at: 6 }, { who: GM_SENDER, text: 'It creaks.', at: 7 }];
    expect((await away().post(voice('s-10', 'part/1')).set('x-bot-key', key).send({ lines })).status).toBe(200);
    expect(await readLines(FULL, 's-10')).toEqual([lines[0], lines[2]]);
    // A bot restarted mid-session is told where to carry on from.
    expect((await away().post(voice('s-10', 'start')).set('x-bot-key', key)).body).toEqual({ ok: true, parts: 1 });
    activeSessions.delete(FULL);
  });

  it('refuses a part of a session nobody is recording, and a malformed one', async () => {
    const key = await keyFor(FULL);
    expect((await away().post(voice('s-0', 'part/1')).set('x-bot-key', key).send({ lines: [] })).status).toBe(409);
    expect((await away().post(voice('s-0', 'part/0')).set('x-bot-key', key).send({ lines: [] })).status).toBe(400);
    expect((await away().post(voice('s-0', 'part/1')).set('x-bot-key', key).send({ lines: 'nope' })).status).toBe(400);
    expect((await away().post(voice('..', 'start')).set('x-bot-key', key)).status).not.toBe(200);
  });

  it('takes END only once the session has ended and every part is in, then takes no more parts', async () => {
    // Development: END saves and stops there, so the files are still here to read (voicePipeline.test.ts runs the rest).
    process.env.NODE_ENV = 'development';
    const key = await keyFor(FULL);
    activeSessions.set(FULL, 's-11');
    await away().post(voice('s-11', 'start')).set('x-bot-key', key);
    await away().post(voice('s-11', 'part/1')).set('x-bot-key', key).send({ lines: [] });
    expect((await away().post(voice('s-11', 'end')).set('x-bot-key', key).send({ parts: 1 })).status).toBe(409); // still running
    activeSessions.delete(FULL);
    const missing = await away().post(voice('s-11', 'end')).set('x-bot-key', key).send({ parts: 2 });
    expect(missing.status).toBe(409);
    expect(missing.body.error).toContain('2');
    expect((await away().post(voice('s-11', 'end')).set('x-bot-key', key).send({ parts: 1 })).status).toBe(200);
    expect((await endOf(FULL, 's-11'))?.parts).toBe(1);
    expect((await away().post(voice('s-11', 'part/2')).set('x-bot-key', key).send({ lines: [] })).status).toBe(409);
  });
});

describe('the development steps', () => {
  const dev = (rest: string) => `/api/campaigns/${FULL}/discord/dev/voice${rest}`;

  it('are there only in development, and only from this machine', async () => {
    process.env.NODE_ENV = 'production';
    expect((await host().get(dev(''))).status).toBe(404);
    process.env.NODE_ENV = 'development';
    expect((await away().get(dev(''))).status).toBe(404);
    expect((await host().get(dev(''))).status).toBe(200);
  });

  it('list each recorded session and run a step on one', async () => {
    process.env.NODE_ENV = 'development';
    await markStarted(FULL, 's-20');
    await savePart(FULL, 's-20', 1, [{ who: 'Aria', text: 'I open the door.', at: 5 }]);
    expect((await host().get(dev(''))).body).toContainEqual({ sessionId: 's-20', parts: 1, ended: false, aggregated: false });
    expect((await host().post(dev('/s-20/nonsense'))).status).toBe(404);
    expect((await host().post(dev('/s-20/toString'))).status).toBe(404);
    const res = await host().post(dev('/s-20/aggregate'));
    expect(res.status).toBe(200);
    expect(await readAggregated(FULL, 's-20')).toHaveLength(1);
    expect((await host().post(dev('/s-20/cleanup'))).status).toBe(200);
    expect(await isRecorded(FULL, 's-20')).toBe(false);
  });
});
