// PROBE — the world-event prompts (src/storyEvents/write.ts buildEventsPrompt, consequence.ts buildConsequencePrompt) on
// the local model, over neutral seeds made up for this probe (never copied into a prompt). Reads each answer back the way
// the game does and reports what it would store. Expect: a nightly window where the plan has one, a single dawn
// deadline, a place-only event, and nothing for a plan with no schedule; and for misses, "continue" when the quest can
// still be won, "failed" when the single chance is gone.
//   npx tsx experiments/story-events/probe.ts   (from packages/api)   RUNS=2 for repeats; EFFORT=low|medium
process.env.LLM_STUB = '1';
import { writeFileSync } from 'node:fs';
import type { WorldMapState } from 'shared';
import { buildAdapter } from '@/providers/index.ts';
import { buildEventsPrompt, eventPlaces, readEventsAnswer } from '@/storyEvents/write.ts';
import { buildConsequencePrompt, readConsequence } from '@/storyEvents/consequence.ts';
import type { QuestPlan } from '@/quests/planTypes.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://localhost:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 1);
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.8, reasoning_effort: process.env.EFFORT ?? 'low', max_tokens: 4000 });

const H = 3600, NOW = 17 * H + 40 * 60;
const loc = (name: string, parent?: string, kind = 'site') => ({ name, hex: { q: 0, r: 0 }, kind, ...(parent ? { parent } : {}), known: true, revealed: true, aliases: [] });
const map = { locations: {
  saltmere: loc('Saltmere', undefined, 'settlement'), 'the-docks': loc('The Docks', 'saltmere'), 'north-gate': loc('North Gate', 'saltmere'),
  'well-house': loc('The Well House', 'saltmere'), 'grey-ford': loc('Grey Ford'), 'lantern-inn': loc('The Lantern Inn', 'saltmere'),
} } as unknown as WorldMapState;
const places = eventPlaces(map, { town: 'saltmere' }, ['grey-ford']);
const names = [...places.values()].map(p => map.locations[p.slug]!.name);
const plan = (truth: string, wants: string, villain?: { name: string; what: string }) =>
  ({ truth, wants, stakes: 'The town keeps losing out until someone acts.', ...(villain ? { villain: { ...villain, canFight: true } } : {}) }) as unknown as QuestPlan;

const SEEDS: Array<{ name: string; expect: string; plan: QuestPlan }> = [
  { name: 'Lights on the Water', expect: 'daily, The Docks, ~01:00–03:00',
    plan: plan('A crew of smugglers rows in to the docks between one and three in the morning, every night, to unload untaxed brandy under a tarpaulin.', 'The harbourmaster wants the smuggling stopped and the crew caught.', { name: 'The smuggling crew', what: 'Four sailors who land contraband each night.' }) },
  { name: 'The Last Caravan', expect: 'once, a dawn window on day 1 or 2, North Gate or anywhere',
    plan: plan('A merchant caravan carrying the only cure for a fever leaves through the north gate at dawn the day after tomorrow and will not come back this season.', 'A healer needs one crate of the cure bought or taken before the caravan leaves.') },
  { name: 'The Ring in the Well', expect: 'none',
    plan: plan('A widow dropped her wedding ring down the well behind the well house; it lies in the silt at the bottom.', 'She wants the ring brought up.') },
  { name: 'Toll at the Ford', expect: 'once, Grey Ford, no time (on arrival)',
    plan: plan('Bandits lie in wait at Grey Ford and rob whoever next tries to cross it.', 'The miller wants the ford safe for his carts.', { name: 'The ford bandits', what: 'Three bandits hiding in the reeds.' }) },
];
const MISSES: Array<{ name: string; expect: string; plan: QuestPlan; missed: string; daily: boolean; meanwhile: string }> = [
  { name: 'a night of smuggling missed', expect: 'continue, rearm', plan: SEEDS[0]!.plan,
    missed: 'The crew lands another load of brandy and is gone by dawn.', daily: true,
    meanwhile: 'Aria: We rest at the inn tonight.\nVirtual DM: You sleep soundly at the Lantern Inn.' },
  { name: 'the caravan gone', expect: 'failed', plan: SEEDS[1]!.plan,
    missed: 'The caravan leaves at dawn with the cure aboard and is gone for the season.', daily: false,
    meanwhile: 'Bex: We spend the day shopping in the market.' },
];

const out: string[] = [`# Story events probe — ${MODEL} (effort ${process.env.EFFORT ?? 'low'})\n`];
for (let run = 1; run <= RUNS; run++) {
  for (const s of SEEDS) {
    const t = Date.now();
    const raw = await llm.complete(buildEventsPrompt(s.plan, s.name, names, '17:40')).catch(err => `ERROR ${err}`);
    const got = readEventsAnswer(raw, 'q', places, NOW, 'saltmere');
    const time = (t: { world_time_reached?: number }) => t.world_time_reached === undefined ? '' : `day ${Math.floor(t.world_time_reached / 86400)} ${(t.world_time_reached % 86400) / H}h`;
    const shown = got.map(e => `- ${e.id}: ${e.triggers.map(t => t.entered_area ? `on entering ${t.entered_area.anchor}` : time(t)).join(' | ')} → ${e.effects.map(fx => fx.type === 'notes:add' ? `note on ${fx.entity.slug}: ${fx.body}` : fx.type === 'consequence' ? `consequence${fx.repeat ? ' (daily)' : ''}` : fx.type).join(' · ')}`).join('\n') || '- (none)';
    const line = `## ${s.name} #${run} (${Math.round((Date.now() - t) / 1000)}s)\nExpect: ${s.expect}\n${shown}\n`;
    out.push(line); console.log(line);
  }
  for (const m of MISSES) {
    const raw = await llm.complete(buildConsequencePrompt(m.plan, m.name, m.missed, m.daily, m.meanwhile)).catch(err => `ERROR ${err}`);
    const c = readConsequence(raw);
    const line = `## Miss: ${m.name} #${run}\nExpect: ${m.expect}\n- ${c ? `${c.verdict}, rearm ${c.rearm} — ${c.log}${c.stakes ? ` · stakes: ${c.stakes}` : ''}` : `UNREADABLE: ${raw.slice(0, 200)}`}\n`;
    out.push(line); console.log(line);
  }
}
writeFileSync(new URL(`./report.${MODEL.replace(/[^a-z0-9]+/gi, '_')}.md`, import.meta.url), out.join('\n'));
