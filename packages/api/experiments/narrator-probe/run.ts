// CONSISTENCY PROBE — the narrator (the DM reply and its tags) on the local model, over the moments autoplay caught it
// getting wrong (cases.ts). The game's own path: getDMResponse on a throwaway copy of the veyr-dungeons fixture, set up
// as each case says (place, talk, clock, open quests, the chat just before), with one hero copied in from veyr-c2 (read,
// never changed). Each reply's tags are read by processVdmResponse and nothing is applied, so every run answers the same
// moment. A case passes when every run holds. Minutes a pass — run it after any narrator prompt change.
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
import { processVdmResponse } from '@/tag-processor.ts';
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

async function main() {
  await forceLocalOnly();
  const adapter = await localAdapter();
  const cases = CASES.filter(c => !ONLY || ONLY.includes(c.id));
  console.log(`narrator-probe — ${LOCAL_MODEL}, ${RUNS} runs, ${cases.length} cases\n`);
  let pass = 0, good = 0;
  for (const c of cases) {
    const slug = await setUp(c);
    const wrong: string[] = [];
    try {
      for (let i = 0; i < RUNS; i++) {
        const text = await getDMResponse(slug, 'all', false);
        const reply: Reply = { text, prose: stripDmTags(text), effects: (await processVdmResponse(text, adapter)).effects };
        const why = c.check(reply) ?? leaks(reply);
        if (why) wrong.push(`${why} — "${reply.prose.replace(/\s+/g, ' ').slice(0, 140)}"`);
      }
    } finally { await deleteCampaign(slug).catch(() => {}); }
    good += RUNS - wrong.length; if (!wrong.length) pass++;
    console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${c.id.padEnd(22)} ${RUNS - wrong.length}/${RUNS}`);
    for (const w of [...new Set(wrong)]) console.log(`       ${w}`);
  }
  console.log(`\n${pass}/${cases.length} cases every run · ${good}/${cases.length * RUNS} runs right`);
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => process.exit());
