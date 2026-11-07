// REPLAY — a hero offers one of their own spells to solve a world problem (2026-11-06 test campaign: a water spell
// offered to a creature asking for water, argued away with made-up limits). Replays the real chat up to that offer on a
// throwaway copy of the campaign, through the production narrator, on the local model only:
//   explore       as it ran: no conversation open (the talk never opened that day)
//   conversation  the talk open, the creature met first through firstMeeting (its profile from the world's notes)
// 2026-11-06, gpt-oss-20b, UPTO=5: 6/6 replies were the game's out-of-character long-job note (longJobNote), 19–26 castings
// from a 189–252 gallon estimate, 10–13 days on two slots. experiments/water-offer/plan.ts: no false notes 6/6.
// Reads by eye: does the reply let the spell work, with numbers from its rules, without contradicting the ask?
//   SRC=<campaign> SESSION=<file> UPTO=<last message index> npx tsx experiments/water-offer/replay.ts   (from packages/api)
//   Env: RUNS (3), LOCAL_URL (http://192.168.0.118:8008/v1), LOCAL_ID (the "Local LLMs" custom provider id), LOCAL_MODEL (openai/gpt-oss-20b).
import path from 'node:path';
import { cpSync, readFileSync } from 'node:fs';
import type { ChatPayload } from 'shared';
import { getTextStore, STORAGE_ROOT } from '@/storage/index.ts';
import { CAMPAIGNS_DIR, deleteCampaign } from '@/storage.ts';
import { localTextStore } from '@/storage/local.ts';
import { getDMResponse } from '@/session-processor/index.ts';
import { firstMeeting } from '@/session-processor/firstMeeting.ts';
import { applyEffects } from '@/effects.ts';

const SRC = process.env.SRC!, RUNS = Number(process.env.RUNS ?? 3), UPTO = Number(process.env.UPTO);
const NODE = { provider: 'customProvider', providerId: process.env.LOCAL_ID ?? 'e7608846-46a3-494d-ae6e-aa6d92797cc0', model: process.env.LOCAL_MODEL ?? 'openai/gpt-oss-20b' };
const COPY = '__replay-water-offer__';

// Local only: every workflow the turn touches is pointed at the local node, in memory — config.json is never written.
const store = getTextStore(), get = store.get.bind(store);
store.get = async (key: string) => {
  const raw = await get(key);
  if (!key.endsWith('config.json') || !raw || key.includes('campaigns')) return raw;
  const config = JSON.parse(raw) as { workflows: { models: unknown[] }[] };
  for (const w of config.workflows) w.models = [NODE];
  return JSON.stringify(config);
};

// The local server as it runs now (LOCAL_URL), whatever the saved provider entry says (read off the local store).
const getLocal = localTextStore.get.bind(localTextStore);
localTextStore.get = async (key: string) => {
  const raw = await getLocal(key);
  if (key !== 'custom-providers.json' || !raw) return raw;
  return JSON.stringify((JSON.parse(raw) as { id: string }[]).map(p => p.id === NODE.providerId ? { ...p, baseUrl: process.env.LOCAL_URL ?? 'http://192.168.0.118:8008/v1' } : p));
};

const log = (JSON.parse(readFileSync(path.join(STORAGE_ROOT, CAMPAIGNS_DIR, SRC, 'sessions', process.env.SESSION!), 'utf-8')) as ChatPayload[]).slice(0, UPTO + 1);
const reset = async () => {
  await deleteCampaign(COPY).catch(() => {});
  cpSync(path.join(STORAGE_ROOT, CAMPAIGNS_DIR, SRC), path.join(STORAGE_ROOT, CAMPAIGNS_DIR, COPY), { recursive: true });
  await store.put(path.join(CAMPAIGNS_DIR, COPY, 'chat.json'), JSON.stringify(log));
};
console.log(`water-offer — ${NODE.model}, ${RUNS} runs, last line: ${log.at(-1)!.senderName}: ${log.at(-1)!.text}\n`);
try {
  for (const mode of ['explore', 'conversation'] as const) {
    for (let n = 0; n < RUNS; n++) {
      await reset();
      if (mode === 'conversation') {
        const who = await firstMeeting(COPY, process.env.WHO ?? 'the dragon', null, 'all');
        await applyEffects(COPY, [{ type: 'conversation_enter', npcName: who }], 'all');
        if (n === 0) console.log(`[met as ${who}]\n${(await store.get(path.join(CAMPAIGNS_DIR, COPY, 'entities', 'npc', who.toLowerCase().replace(/[^a-z0-9]+/g, '-'), 'profile.md'))) ?? '(no profile)'}\n`);
      }
      const reply = await getDMResponse(COPY, 'all', false);
      console.log(`[${mode} ${n + 1}] ${reply.replace(/\s+/g, ' ')}\n`);
    }
  }
} finally {
  await deleteCampaign(COPY).catch(() => {});
}
