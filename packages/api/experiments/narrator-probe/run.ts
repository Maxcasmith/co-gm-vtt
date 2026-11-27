// CONSISTENCY PROBE — the narrator (the DM reply and its tags) on the local model, over the moments autoplay caught it
// getting wrong (cases.ts). The game's own path: getDMResponse on a throwaway copy of the veyr-dungeons fixture, set up
// as each case says (place, talk, clock, open quests, the chat just before), with one hero copied in from veyr-c2 (read,
// never changed). Each reply's tags are read by processVdmResponse and nothing is applied, so every run answers the same
// moment. Two rates: the narrator's own tags, and the reply as the game takes it (its guards and after-reply backups,
// asTheGameTakesIt). A case passes when every run holds. Minutes a pass — run it after any narrator prompt change.
//
//   npx tsx experiments/narrator-probe/run.ts      RUNS (5) · ONLY=informant-names-site,evening-time
// Local model only (experiments/autoplay/localOnly.ts — LOCAL_MODEL, default openai/gpt-oss-20b).
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stripDmTags, type ChatPayload } from 'shared';
import { deleteCampaign, readManifest, writeManifest, readQuests, upsertQuests } from '@/storage.ts';
import { applyEffects } from '@/effects.ts';
import { postChat } from '@/partyGroups.ts';
import { getDMResponse } from '@/session-processor/index.ts';
import { FIXES_TIME, processVdmResponse, repairMissedEvent, type TagEffect } from '@/tag-processor.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { heardOf } from '@/townDirections.ts';
import { onlyAsks, rewardFromSpeech } from '@/quests/effects.ts';
import { meantHour } from '@/storyEvents/tags.ts';
import { clockSecs } from '@/storyEvents/write.ts';
import { forceLocalOnly, localAdapter, LOCAL_MODEL } from '../autoplay/localOnly.ts';

import { CASES, HERO, leaks, type Case, type Reply } from './cases.ts';

const RUNS = Number(process.env.RUNS ?? 5);
const ONLY = process.env.ONLY?.split(',');
const API = path.resolve(import.meta.dirname, '../..');
const CAMPAIGNS = path.join(API, 'storage/campaigns');
const FIXTURE = path.join(API, 'experiments/autoplay/fixtures/veyr-dungeons');
const HERO_FROM = path.join(CAMPAIGNS, 'veyr-c2/party');

/** A fresh copy of the fixture with the hero in it, set up as the case says. */
async function setUp(c: Case): Promise<string> {
  const slug = `__narrator-probe-${c.id}-${process.pid}`;
  await deleteCampaign(slug).catch(() => {});
  const dst = path.join(CAMPAIGNS, slug);
  await fs.cp(FIXTURE, dst, { recursive: true });
  const metaFile = path.join(dst, 'world.json');
  const meta = JSON.parse(await fs.readFile(metaFile, 'utf8')) as Record<string, unknown>;
  await fs.writeFile(metaFile, JSON.stringify({ ...meta, id: randomUUID(), name: `Narrator probe ${c.id}`, campaignDir: slug }, null, 2));
  for (const id of await fs.readdir(HERO_FROM)) {
    const char = JSON.parse(await fs.readFile(path.join(HERO_FROM, id, 'character.json'), 'utf8').catch(() => '{}')) as { name?: string };
    if (char.name === HERO) await fs.cp(path.join(HERO_FROM, id), path.join(dst, 'party', id), { recursive: true, filter: p => !/\.(png|jpe?g|webp)$/i.test(p) });
  }
  if (c.at) await applyEffects(slug, [{ type: 'travel', locationName: c.at }], 'all');
  if (c.clock !== undefined) { const m = (await readManifest(slug))!; await writeManifest(slug, { ...m, worldTimeSecs: Math.floor(m.worldTimeSecs / 86400) * 86400 + c.clock }); }
  if (c.open?.length) await upsertQuests(slug, (await readQuests(slug, ['undiscovered'])).filter(q => c.open!.includes(q.id)).map(q => ({ ...q, status: 'open' as const })));
  if (c.talking) await applyEffects(slug, [{ type: 'conversation_enter', npcName: c.talking }], 'all');
  const line = (who: string, text: string): ChatPayload => who === HERO ? { text, senderName: HERO, timestamp: Date.now() }
    : who === 'DM' ? { text, senderName: 'Virtual DM', timestamp: Date.now() }
    : { text, senderName: `${who} (Virtual DM)`, speaker: who, timestamp: Date.now() };
  for (const l of [...(c.before ?? []), { who: HERO, text: c.said }]) await postChat(slug, line(l.who, l.text), 'all');
  return slug;
}

/** The reply as session.ts takes it, nothing applied: a question opens no job; the RUMOR, missed-event and agreed-reward
 * backups run when their tag is missing; event hours as applyEventTags reads them (at the case's clock). */
async function asTheGameTakesIt(slug: string, c: Case, r: Reply, adapter: StoryProviderAdapter): Promise<TagEffect[]> {
  const out = r.effects.filter(e => e.type !== 'quest_add' || !onlyAsks(c.said));
  const heard = out.some(e => e.type === 'rumor') ? null : await heardOf(slug, r.prose);
  if (heard) out.push({ type: 'rumor', locationName: heard });
  const missed = !out.some(e => e.type === 'event_add') && FIXES_TIME.test(r.prose) ? await repairMissedEvent(r.prose, c.said, adapter) : null;
  if (missed) out.push(missed);
  const priced = await rewardFromSpeech(slug, out, [{ speaker: c.talking, text: r.text }], null).catch(() => null);
  if (priced) out.push(priced);
  const now = (await readManifest(slug))!.worldTimeSecs ?? 0;
  const hhmm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`;
  return out.map(e => e.type === 'event_add' ? { ...e, time: hhmm(meantHour(clockSecs(e.time), e.days, now) ?? 0) } : e);
}

async function main() {
  await forceLocalOnly();
  let built = 0, withGender = 0;
  const adapter = await localAdapter();
  const cases = CASES.filter(c => !ONLY || ONLY.includes(c.id));
  console.log(`narrator-probe — ${LOCAL_MODEL}, ${RUNS} runs, ${cases.length} cases\n`);
  let pass = 0, good = 0, gamePass = 0, gameGood = 0;
  for (const c of cases) {
    const slug = await setUp(c);
    const wrong: string[] = [], wrongInGame: string[] = [];
    try {
      for (let i = 0; i < RUNS; i++) {
        const text = await getDMResponse(slug, 'all', false);
        for (const m of text.matchAll(/\[\[NPC_BUILD:([^:[\]]+):/g)) { built++; if (/\|\s*(male|female)\s*$/i.test(m[1]!)) withGender++; }
        const own: Reply = { text, prose: stripDmTags(text), effects: (await processVdmResponse(text, adapter)).effects, withBackups: false };
        const game: Reply = { ...own, effects: await asTheGameTakesIt(slug, c, own, adapter), withBackups: true };
        const why = c.check(own) ?? leaks(own), gameWhy = c.check(game) ?? leaks(game);
        if (why) wrong.push(`${why} — "${own.prose.replace(/\s+/g, ' ').slice(0, 140)}"`);
        if (gameWhy) wrongInGame.push(gameWhy);
      }
    } finally { await deleteCampaign(slug).catch(() => {}); }
    good += RUNS - wrong.length; if (!wrong.length) pass++;
    gameGood += RUNS - wrongInGame.length; if (!wrongInGame.length) gamePass++;
    console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${c.id.padEnd(22)} narrator ${RUNS - wrong.length}/${RUNS} · with the game's backups ${RUNS - wrongInGame.length}/${RUNS}`);
    for (const w of [...new Set(wrong)]) console.log(`       ${w}`);
    for (const w of [...new Set(wrongInGame)]) console.log(`       in game: ${w}`);
  }
  console.log(`\nnarrator alone: ${pass}/${cases.length} cases every run · ${good}/${cases.length * RUNS} runs right`);
  console.log(`with the game's backups: ${gamePass}/${cases.length} cases every run · ${gameGood}/${cases.length * RUNS} runs right`);
  console.log(`NPC_BUILD: ${built} tags · ${withGender} with a gender`);
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => process.exit());
