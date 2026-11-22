// The checker (docs/QUESTLINES.md §1). Whenever a quest resolves or fails, a background Planning-VDM call reads how it
// actually ended and marks every goal — the questline's and the quest's — met, open or blocked, quoting play. The
// engine then decides, never the model: a blocked questline goal loses the questline; every one met completes it (the
// party hands in to its resolver); otherwise the checker's next quest — or a failed quest's replacement — opens at
// once, since the party is already on the questline. A questline that has had MAX_QUESTS_PER_QUESTLINE quests must be
// settled. Never throws, never blocks play: on any failure the questline stays as it was.
import type { Questline, QuestGoal, QuestGoalStatus, WorldMapState } from 'shared';
import type { QuestPlan } from './planTypes.ts';
import { MAX_QUESTS_PER_QUESTLINE } from 'shared';
import { getConfig, listCharacters, newQuest, placeNameKey, readEntity, readQuest, readQuestline, readQuestsById, readWorldMap, resolveLocationSlug, updateWorldMap, upsertQuestlines, upsertQuests, writeEntityPart } from '@/storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { planningStream } from '@/planningProgress.ts';
import { readChatContext } from '@/partyGroups.ts';
import { hintedHex } from '@/worldMap.ts';
import { toSlug } from '@/combat/dice.ts';
import { logDebug, logError } from '@/logger.ts';
import { emitQuests } from './questLog.ts';
import { nameKey, planQuest, readPlan, writePlan } from './plan.ts';
import { goalGaps, readGoal } from './goalRules.ts';
import { checkerPrompt, goalSettledPrompt } from './planPrompts.ts';

/** How a quest ended: done or failed, in a sentence; with each strand of the dungeon it ended in. */
export interface QuestEnding { failed: boolean; how: string; strands?: Array<{ name: string; outcome: string }> }

export interface Verdict {
  goals: Array<{ id: string; status: QuestGoalStatus; evidence: string }>;
  choice?: string;
  villainEscaped?: boolean;
  next?: { name: string; description: string; goals: Array<{ text: string; task: string }>; site?: { name: string; hint: string; brief: string } };
  fallout?: { name: string; description: string };
}

const STATUSES: readonly QuestGoalStatus[] = ['open', 'met', 'blocked'];
const s = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

/** The checker's answer, checked against the engine's rules. Gaps come back as one string. */
export function checkVerdict(raw: unknown, o: { lineGoals: QuestGoal[]; questGoals: QuestGoal[]; choices: string[]; earlier: string[]; atCap: boolean; heroes: string[]; failed?: boolean; settled?: Set<string> }): Verdict | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  const said = new Map((Array.isArray(r.goals) ? r.goals : []).map(x => {
    const g = (x ?? {}) as Record<string, unknown>;
    return [s(g.id), { id: s(g.id), status: s(g.status).toLowerCase() as QuestGoalStatus, evidence: s(g.evidence) }] as const;
  }));
  // A quest goal left out reads from how the quest ended (20b often lists only the questline's) — a questline goal never does.
  const ended: QuestGoalStatus | '' = o.failed === undefined ? '' : o.failed ? 'blocked' : 'met';
  // A goal the confirmation sent back is open, whatever the checker says again — it only has to write what comes next.
  const goals = [...o.lineGoals.map(g => o.settled?.has(g.id) ? { ...(said.get(g.id) ?? { evidence: '' }), id: g.id, status: 'open' as QuestGoalStatus } : said.get(g.id) ?? { id: g.id, status: '' as QuestGoalStatus, evidence: '' }), ...o.questGoals.map(g => said.get(g.id) ?? { id: g.id, status: ended as QuestGoalStatus, evidence: '' })];
  for (const g of goals) {
    if (!STATUSES.includes(g.status)) gaps.push(`Goal "${g.id}" needs a status: met, open or blocked.`);
    else if (g.status !== 'open' && !g.evidence) gaps.push(`Goal "${g.id}" is ${g.status}: quote what happened as its evidence.`);
  }
  const line = goals.slice(0, o.lineGoals.length);
  const lost = line.some(g => g.status === 'blocked'), done = line.length > 0 && line.every(g => g.status === 'met');
  const out: Verdict = { goals };
  const choice = s(r.choice);
  if (choice) {
    const hit = o.choices.find(c => c.toLowerCase() === choice.toLowerCase()) ?? o.choices.find(c => choice.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(choice.toLowerCase()));
    if (hit) out.choice = hit; else if (o.choices.length) gaps.push(`"choice" must be one of the options word for word: ${o.choices.map(c => `"${c}"`).join(', ')} — or null.`);
  }
  if (typeof r.villainEscaped === 'boolean') out.villainEscaped = r.villainEscaped;
  const n = (r.next ?? null) as Record<string, unknown> | null;
  if (!lost && !done && !gaps.length) {
    if (o.atCap) gaps.push('This questline has had its last quest: decide every questline goal "met" or "blocked" now.');
    else if (!n || !s(n.name) || !s(n.description)) gaps.push('A questline goal is still open and none is blocked: write "next", the next quest towards it.');
    else {
      // A goal that breaks the rules is dropped while one good one is left — sending the whole answer back for it led 20b
      // to give up on "next" and call the questline met instead.
      const written = (Array.isArray(n.goals) ? n.goals : []).map(readGoal).filter(g => g.text);
      const goalsNext = written.filter(g => !goalGaps('next.goals', [g.text], o.heroes).length).slice(0, 3);
      if (!goalsNext.length) gaps.push(...goalGaps('next.goals', written.map(g => g.text), o.heroes));
      if (o.earlier.some(e => nameKey(e) === nameKey(s(n.name)))) gaps.push(`"${s(n.name)}" is a quest this questline already had — write the next step, not the same one again.`);
      const site = (n.site ?? null) as Record<string, unknown> | null;
      out.next = { name: s(n.name), description: s(n.description), goals: goalsNext, ...(site && s(site.name) ? { site: { name: s(site.name), hint: s(site.hint), brief: s(site.brief) } } : {}) };
    }
  }
  const f = ((Array.isArray(r.fallout) ? r.fallout[0] : r.fallout) ?? null) as Record<string, unknown> | null;
  if (lost && f && s(f.name) && s(f.description)) out.fallout = { name: s(f.name), description: s(f.description) };
  // A lost questline always leaves something behind — the seed of a later one.
  else if (lost && !gaps.length) gaps.push('A questline goal is blocked: write "fallout" — what the failure leaves behind, { "name", "description" }.');
  return gaps.length ? gaps.join(' ') : out;
}

/** A quest id nothing has yet, from its name. */
export async function freshId(cid: string, name: string): Promise<string> {
  const base = toSlug(name) || 'quest';
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!(await readQuest(cid, id))) return id;
  }
}

const mark = (goals: QuestGoal[], v: Verdict, at: number): QuestGoal[] => goals.map(g => {
  const said = v.goals.find(x => x.id === g.id);
  return said && said.status !== g.status ? { ...g, status: said.status, ...(said.evidence ? { evidence: said.evidence } : {}), at } : g;
});

/** What the checker reads: the questline, the quest that ended, its plan, the quests before it, and the play. */
export interface CheckContext {
  line: Pick<Questline, 'name' | 'goals' | 'hook' | 'questIds'>;
  quest: { name: string; description: string; goals: QuestGoal[] };
  plan?: Pick<QuestPlan, 'truth' | 'villain' | 'setback'> | null;
  earlier: Array<{ name: string; status: string; how: string }>;
  ending: QuestEnding;
  chat: string;
  heroes: string[];
}

/** The checker's call on its own — no storage: the model's verdict, held to the engine's rules, or null when no answer
 * stands after its tries. The game's runChecker and the questline suites (experiments/questlines) both ask it. */
export async function askChecker(a: StoryProviderAdapter, c: CheckContext): Promise<Verdict | null> {
  const atCap = c.line.questIds.length >= MAX_QUESTS_PER_QUESTLINE;
  const prompt = checkerPrompt({
    questline: { name: c.line.name, goals: c.line.goals, quests: c.earlier, ...(c.line.hook ? { outline: c.line.hook.outline } : {}) },
    quest: c.quest, ended: { failed: c.ending.failed, how: c.ending.how },
    ...(c.plan ? { plan: c.plan } : {}),
    strands: c.ending.strands ?? [], chat: c.chat, atCap,
  });
  const settled = new Set<string>();
  const check = (raw: unknown) => checkVerdict(raw, { lineGoals: c.line.goals, questGoals: c.quest.goals, choices: c.plan?.setback?.choice.options.map(o => o.choice) ?? [], earlier: [c.quest.name, ...c.earlier.map(q => q.name)], atCap, heroes: c.heroes, failed: c.ending.failed, settled });
  // A questline goal met or blocked ends the questline — the two costliest calls to get wrong (20b marked a goal that
  // something "stays safe" met while the threat was still out there, and one only not true yet blocked). Each is read
  // again on its own; one the confirmation rejects is held open from then on, and goes back with its reason so the checker
  // writes what comes next. At the cap, the checker must settle them.
  let sentBack = '', verdict: Verdict | null = null;
  for (let round = 0; round < 3; round++) {
    verdict = await focused('questline check', a, () => {}, prompt + sentBack, check, 3);
    if (!verdict || atCap) return verdict;
    const claims = verdict.goals.filter(g => c.line.goals.some(l => l.id === g.id) && g.status !== 'open');
    const rejected: string[] = [];
    for (const g of claims) {
      const goal = c.line.goals.find(l => l.id === g.id)!.text;
      const ok = await focused('goal confirm', a, () => {}, goalSettledPrompt({ goal, status: g.status as 'met' | 'blocked', evidence: g.evidence, how: c.ending.how, chat: c.chat }), raw => {
        const r = (raw ?? {}) as Record<string, unknown>;
        // Blocked: only when what the goal needs is gone for good — the engine decides from the model's reading.
        if (g.status === 'blocked') {
          if (typeof r.goneForGood !== 'boolean' || !s(r.needs)) return 'Answer "needs" and "goneForGood" (true or false), with "why".';
          return { right: r.goneForGood, why: [r.goneForGood ? '' : `${s(r.needs)} is not gone for good`, s(r.why)].filter(Boolean).join(' — ') };
        }
        // Met: the model reads the three facts, the engine decides — a goal that something stays as it is waits for the threat to go.
        if (![r.trueNow, r.stays, r.threatGone].every(x => typeof x === 'boolean')) return 'Answer "trueNow", "stays" and "threatGone", each true or false, with "why".';
        const right = r.trueNow === true && (r.stays !== true || r.threatGone === true);
        const why = r.trueNow !== true ? 'it is not true now' : right ? '' : 'it must stay so, and the threat to it is still out there';
        return { right, why: [why, s(r.why)].filter(Boolean).join(' — ') };
      }, 2);
      if (ok && !ok.right) { settled.add(g.id); rejected.push(`"${g.id}" is not ${g.status}${ok.why ? ` (${ok.why})` : ''}`); }
    }
    if (!rejected.length) return verdict;
    logDebug(`[questline] confirmation sent back: ${rejected.join('; ')}`);
    sentBack = `\n\nYour last answer was sent back: ${rejected.join('; ')}. Those goals are open: write "next", the next quest towards them.`;
  }
  return verdict;
}

/** Runs the checker on a quest that just resolved or failed, and applies what it found. `adapter`: a test's model. */
export async function runChecker(cid: string, questId: string, ending: QuestEnding, adapter?: StoryProviderAdapter): Promise<void> {
  try {
    const quest = await readQuest(cid, questId);
    const line = quest && await readQuestline(cid, quest.questlineId);
    if (!quest || !line) return;
    // A questline nobody planned has no goals to check: its one quest done is the job done.
    if (line.status === 'dormant') {
      if (!quest.goals.length && line.questIds.length === 1) await upsertQuestlines(cid, [{ ...line, status: ending.failed ? 'lost' : 'complete', outcome: ending.how }]);
      return void emitQuests(cid);
    }
    if (line.status !== 'active') return;
    const plan = await readPlan(cid, questId);
    const earlierQuests = await readQuestsById(cid, line.questIds.filter(id => id !== questId));
    const chat = (await readChatContext(cid, 'all')).slice(-40).map(m => `[${m.senderName}]: ${m.text}`).join('\n').slice(-6000);
    const base = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
    const a: StoryProviderAdapter = adapter ?? { ...base, stream: p => planningStream(cid, 'questCheck', `Where "${line.name}" stands`, base, p) };
    const verdict = await askChecker(a, {
      line, quest: { name: quest.name, description: quest.description, goals: quest.goals }, plan, ending, chat,
      earlier: earlierQuests.map(q => ({ name: q.name, status: q.status, how: q.log.at(-1)?.text ?? q.description })),
      heroes: (await listCharacters(cid)).map(c => c.name),
    });
    if (!verdict) { logError('quests/checker', new Error(`no usable verdict for "${quest.name}" — "${line.name}" stays as it was`)); return; }
    await apply(cid, line, questId, verdict, ending);
  } catch (err) { logError('quests/checker', err); }
}

/** What a verdict changes: the goals, the questline's state, the plan's choice, and the next quest or the fallout. */
async function apply(cid: string, line: Questline, questId: string, v: Verdict, ending: QuestEnding): Promise<void> {
  const at = Date.now();
  const quest = (await readQuest(cid, questId))!;
  await upsertQuests(cid, [{ ...quest, goals: mark(quest.goals, v, at) }]);
  const plan = await readPlan(cid, questId);
  if (plan && (v.choice || v.villainEscaped !== undefined)) await writePlan(cid, { ...plan, ...(v.choice ? { choice: v.choice } : {}), ...(v.villainEscaped !== undefined ? { villainEscaped: v.villainEscaped } : {}) });
  const goals = mark(line.goals, v, at);
  const lost = goals.some(g => g.status === 'blocked'), done = goals.every(g => g.status === 'met');
  const newQuests: Array<{ id: string; name: string }> = [];
  if (lost || done) {
    await upsertQuestlines(cid, [{ ...line, goals, status: lost ? 'lost' : 'complete', outcome: ending.how, ...(v.fallout ? { fallout: v.fallout } : {}) }]);
    // What a lost questline leaves behind is the seed of a later one — a hook nobody has found yet.
    if (lost && v.fallout) {
      const id = await freshId(cid, v.fallout.name);
      await upsertQuestlines(cid, [{ id: `ql-${id}`, name: v.fallout.name, status: 'dormant', goals: [], questIds: [id], source: 'loose-end', ...(line.resolver ? { resolver: line.resolver } : {}) }]);
      await upsertQuests(cid, [newQuest({ id, name: v.fallout.name, description: v.fallout.description, status: 'undiscovered', log: [], addedAt: new Date().toISOString().slice(0, 10), questlineId: `ql-${id}`, ...(quest.relatedLocation ? { relatedLocation: quest.relatedLocation } : {}) })]);
    }
  } else if (v.next) {
    await upsertQuestlines(cid, [{ ...line, goals }]);
    const id = await freshId(cid, v.next.name);
    const site = v.next.site ? await placeSite(cid, v.next.site, plan?.site?.slug ?? quest.relatedLocation) : undefined;
    const relatedLocation = site ?? quest.relatedLocation;
    await upsertQuests(cid, [newQuest({
      id, name: v.next.name, description: v.next.description, status: 'open', addedAt: new Date().toISOString().slice(0, 10),
      log: [{ date: new Date().toISOString().slice(0, 10), text: ending.how }], questlineId: line.id,
      goals: v.next.goals.map((g, i) => ({ id: `g${i + 1}`, text: g.text, ...(g.task !== g.text ? { task: g.task } : {}), status: 'open' })),
      ...(quest.relatedNpc ? { relatedNpc: quest.relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}),
    })]);
    newQuests.push({ id, name: v.next.name });
    void planQuest(cid, id, null);
  } else await upsertQuestlines(cid, [{ ...line, goals }]);
  console.log(`[questline] ${line.name}: ${lost ? 'lost' : done ? 'complete' : v.next ? `next — ${v.next.name}` : 'unchanged'}`);
  await emitQuests(cid, newQuests);
}

/** A site named after a part of the place the quest was at, or of a place beside it in its town ("Weigh House yard" for
 * The Weigh House) is that place — never a new site on the world map (veyr-c1 2026-11-21: the yard became a hex outside
 * town, and the guards waiting there were never met). The longest matching name wins. */
export function partOfPlace(map: Pick<WorldMapState, 'locations'> | null, name: string, from: string | undefined): string | undefined {
  const here = from && map?.locations[from];
  if (!here) return undefined;
  const town = here.parent ?? from;
  const words = `-${placeNameKey(name)}-`;
  return Object.entries(map.locations)
    .filter(([s, l]) => (s === from || (l.parent === town && s !== town)) && words.includes(`-${placeNameKey(l.name)}-`))
    .sort(([, a], [, b]) => placeNameKey(b.name).length - placeNameKey(a.name).length)[0]?.[0];
}

/** A place the questline carries on at, on the map and known (they've just learned of it). Its slug. */
async function placeSite(cid: string, site: NonNullable<NonNullable<Verdict['next']>['site']>, from: string | undefined): Promise<string> {
  const slug = partOfPlace(await readWorldMap(cid), site.name, from) ?? await resolveLocationSlug(cid, site.name);
  await updateWorldMap(cid, map => {
    if (!map.locations[slug]) map.locations[slug] = { name: site.name, hex: hintedHex(map, (from && map.locations[from]?.hex) || { q: 0, r: 0 }, site.hint || undefined, slug), kind: 'site', known: false, revealed: true, addedInPlay: true, aliases: [] };
    else map.locations[slug]!.revealed = true;
  });
  if (!(await readEntity(cid, 'location', slug))) await writeEntityPart(cid, 'location', slug, 'profile', `# ${site.name}\n\n## DM Notes\n**Kind:** site\n${site.brief}\n`);
  return slug;
}
