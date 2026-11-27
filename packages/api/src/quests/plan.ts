// Planning VDM, in the background, the moment the party takes a quest: its plan (quests/planTypes.ts). Two focused
// calls, each checked by the engine with one retry naming every gap (utils/llmJson.ts focused) — the truth first,
// then the parts of the adventure written from it — then the engine places what they named: leads and the site go
// on the map hidden until someone tells the party (RUMOR), new people get a profile and what they know.
// Structure is the engine's (size, twist, which sites are near); the model only writes what fills it.
import type { GroupColor, Hex, Quest, Questline, QuestReward } from 'shared';
import { isDungeonQuest, trackTown } from 'shared';
import { getConfig, listCharacters, listEntitySlugs, readCampaignFile, readEntity, readQuestline, readQuestsById, readWorldMap, resolveLocationSlug, updateEntityPart, updateWorldMap, upsertQuestlines, upsertQuests, writeCampaignFile, writeEntityPart } from '@/storage.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { planningStream } from '@/planningProgress.ts';
import { placeAsObject } from '@/clearProse.ts';
import { fleshOutPoster, parseReward } from '@/missives.ts';
import { scheduledFor, writeStoryEvents } from '@/storyEvents/write.ts';
import { addPlacesInside, hintedHex, settlementOf } from '@/worldMap.ts';
import { poiMarks } from '@/pointOfInterest.ts';
import { groupTrack } from '@/partyGroups.ts';
import { logDebug, logError } from '@/logger.ts';
import { toSlug } from '@/combat/dice.ts';
import { goalJudgePrompt, goalsPrompt, premisePrompt, phasesPrompt, type GoalsInput, type PhasesInput } from './planPrompts.ts';
import { goalGaps, readGoal } from './goalRules.ts';
import { LEAD_KINDS, PAY_CAP_GP_PER_LEVEL, QUEST_NEEDS, QUEST_SHAPES, type QuestNeeds, type QuestShape, candidateSites, coinCp, ownSiteOf, sizeFor, twistFor, type Coin, type LeadKind, type QuestLead, type QuestPlan, type QuestSize } from './planTypes.ts';

const planFile = (id: string) => `quest-plans/${id}.json`;

export async function readPlan(cid: string, questId: string): Promise<QuestPlan | null> {
  const raw = await readCampaignFile(cid, planFile(questId));
  return raw ? JSON.parse(raw) as QuestPlan : null;
}
export const writePlan = (cid: string, plan: QuestPlan) => writeCampaignFile(cid, planFile(plan.questId), JSON.stringify(plan, null, 2));

// ── The engine's checks ─────────────────────────────────────────────────────────────────────────────────────────

// A small model sometimes answers a text field as a list of sentences — read it as the text it meant.
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : Array.isArray(x) && x.every(y => typeof y === 'string') ? x.join(' ').trim() : '');
/** Words that say what someone is, not who — never enough on their own to call two people the same. */
const TITLES = new Set(['captain', 'abbot', 'master', 'mistress', 'foreman', 'farmer', 'old', 'sir', 'lady', 'lord', 'brother', 'sister', 'mother', 'father', 'reeve', 'mayor', 'the', 'widow', 'goodwife', 'elder', 'sergeant', 'steward', 'priest', 'young', 'warden', 'headwoman', 'headman', 'herbwife', 'healer', 'chief']);
/** A place name as matched: no leading article, no punctuation ("The Old Mill" ~ "old mill"). */
export const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/^\s*the\s+/, '').replace(/\s+/g, ' ').trim();
/** The words of someone's name that say who they are — "Mother Hesk" → ["hesk"]. */
const personKey = (n: string) => nameKey(n).split(' ').filter(w => w.length > 2 && !TITLES.has(w));
const samePerson = (key: string[], other: string) => key.length > 0 && key.some(w => nameKey(other).split(' ').includes(w));
const sentences = (t: string) => t.split(/[.!?]+(?:\s|$)/).filter(s => s.trim().length > 2).length;
const vague = (texts: string[]) => texts.flatMap(placeAsObject);

// ponytail: a verb list ("count", "record" left out: a noble Count, a lost record), so a fair ask using one of these
// ("carry the relic past the wyrm") is retried, and fails the plan after 3 — skipped for escort and recover quests,
// where carrying or fetching through danger is the job. Widen to a classifier call if retries pile up in planning-stats.
const ERRAND = /\b(?:measure|tally|weigh|deliver|carry|fetch|haul|round up|sign the|sign a)\b[^.]*/i;

// ponytail: a word list — an escort or defend truth that says one of these has slid back into a crime already done
// (the truth pass is written around one). Misses a theft told in other words; widen if planning-stats shows it.
// Past tense only: "plans to steal the chest" and "has taken up camp" are the danger ahead, and pass ("has taken the
// bridge" is caught too — a retry costs one call).
const ALREADY_DONE = /\b(?:stole|stolen|seized|snatched|robbed|kidnapped|abducted|taken from|took (?:it|them|the [\w-]+) from|(?:has|have|had) (?:already )?(?:taken|captured) (?:her|his|their|its|the)\b|taken (?:[\w'’-]+ ){1,3}hostage)/i;

// ── The goals pass ──────────────────────────────────────────────────────────────────────────────────────────────

export interface Goals { shape: QuestShape; needs: QuestNeeds; goals: string[]; tasks: string[]; questline?: { name: string; goals: string[] } }


/** The goals pass, checked: a shape, what reaching it takes, its goals — and, for a questline just starting, its own. */
export function checkGoals(raw: unknown, o: { starting: boolean; heroes: string[]; fixed?: string[] }): Goals | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  const list = (x: unknown) => (Array.isArray(x) ? x : []).map(str).filter(Boolean);
  const shape = str(r.shape).toLowerCase() as QuestShape;
  // Read as meant: "dangerous place", "A Trail." — the one of the three it names.
  const needs = (QUEST_NEEDS.find(n => str(r.needs).toLowerCase().includes(n.replace(/^a /, ''))) ?? str(r.needs)) as QuestNeeds;
  if (!QUEST_SHAPES.includes(shape)) gaps.push(`"shape" must be one of: ${QUEST_SHAPES.join(', ')}.`);
  if (!QUEST_NEEDS.includes(needs)) gaps.push(`"needs" must be one of: ${QUEST_NEEDS.join(', ')}.`);
  const written = (Array.isArray(r.goals) ? r.goals : []).map(readGoal).filter(g => g.text);
  const goals = o.fixed?.length ? o.fixed : written.map(g => g.text), lineGoals = list(r.questlineGoals), lineName = str(r.questlineName);
  if (!o.fixed?.length) gaps.push(...goalGaps('goals', goals, o.heroes));
  if (o.starting) {
    gaps.push(...goalGaps('questlineGoals', lineGoals, o.heroes));
    if (!lineName) gaps.push('"questlineName" is missing: the purpose in 2-6 words.');
  }
  if (gaps.length) return gaps.join(' ');
  return { shape, needs, goals, tasks: o.fixed?.length ? o.fixed : written.map(g => g.task), ...(o.starting ? { questline: { name: lineName, goals: lineGoals } } : {}) };
}

/** The goals pass, then the judge on what it wrote (part of the job? checkable? not settling up?) — a goal the judge
 * fails goes back with its reason. The judge is a small model's read: after its last round, the newest goals that met
 * the engine's own checks stand (an unplanned quest is worse than a broad goal). Null only when no answer met those.
 * Shared by planQuest and the probe. */
export async function writeGoals(a: StoryProviderAdapter, input: GoalsInput, rules: Parameters<typeof checkGoals>[1], tries = 3): Promise<Goals | null> {
  let gaps = '', last: Goals | null = null;
  for (let t = 0; t < tries; t++) {
    const prompt = goalsPrompt(input) + (gaps ? `\n\nYour last goals were sent back: ${gaps} Write them again, fixing that.` : '');
    const goals = await focused('quest goals', a, () => {}, prompt, raw => checkGoals(raw, rules), 3);
    if (!goals) return last;
    last = goals;
    const all = [...(rules.fixed?.length ? [] : goals.goals), ...(goals.questline?.goals ?? [])];
    if (!all.length) return goals;
    const verdict = await focused('goal judge', a, () => {}, goalJudgePrompt({ quest: input.quest, goals: all }), raw => checkJudge(raw, all), 2);
    if (!verdict) return goals; // the judge couldn't answer: the engine's own checks stand
    if (!verdict.length) return goals;
    gaps = verdict.join(' ');
    logDebug(`[quest goals] judge sent back (round ${t + 1}): ${gaps}`);
  }
  logDebug('[quest goals] the judge never passed them — the last goals that met the engine\'s checks stand');
  return last;
}

/** The judge's answer as one gap per failing goal; empty when every goal passes. */
export function checkJudge(raw: unknown, goals: string[]): string[] | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(r.goals) ? r.goals as Array<Record<string, unknown>> : [];
  if (list.length !== goals.length) return `Answer for all ${goals.length} goals, one entry each, by "n".`;
  return list.flatMap(x => {
    const g = goals[Number(x.n) - 1];
    if (!g) return [];
    const why = str(x.why);
    return [
      ...(x.asked === false ? [`"${g}" goes beyond what was asked for${why ? ` (${why})` : ''} — the goals are the job itself, never what the one asking hopes follows.`] : []),
      ...(x.checkable === false ? [`"${g}" can't be checked from play${why ? ` (${why})` : ''} — a fact about people, places or things, never a feeling.`] : []),
      ...(x.settling === true ? [`"${g}" is settling up${why ? ` (${why})` : ''} — pay and telling the one who asked belong to the hand-in.`] : []),
    ];
  });
}

// ── The truth pass ──────────────────────────────────────────────────────────────────────────────────────────────

export interface Premise { truth: string; giverBelieves: string; twistWho?: string; twist?: string; stakes: string; wants: string; offer: Coin; canPay: Coin; site?: { name: string; brief: string; hint: string }; villain?: QuestPlan['villain'] }

/** The truth pass, checked: a real truth, a reward the giver could pay, a site for a large quest. Gaps come back as one string. */
export function checkPremise(raw: unknown, o: { size: QuestSize; shape: QuestShape; payCapGp: number; promised?: Coin; twist?: boolean; giverName?: string; ownSite?: string }): Premise | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  const truth = str(r.truth), stakes = str(r.stakes), wants = str(r.wants);
  const believes = str(r.giverBelieves);
  const shape = o.shape;
  if ((shape === 'escort' || shape === 'defend') && ALREADY_DONE.test(`${truth} ${believes}`)) gaps.push(`This is a ${shape} quest, so it looks ahead: nothing has been stolen or taken yet ("${`${truth} ${believes}`.match(ALREADY_DONE)![0]}"). Write "truth" as the danger still to come — who or what ${shape === 'escort' ? 'waits on the way' : 'is coming'}, why, and where — and "giverBelieves" as what the giver wrongly thinks that danger is.`);
  if (sentences(truth) < 2) gaps.push('"truth" must be 3-5 sentences saying what really happened.');
  if (sentences(truth) > 6) gaps.push('"truth" is too tangled: 3-5 sentences, one clear chain of who did what and why.');
  if (o.size !== 'small' && !believes) gaps.push('"giverBelieves" is missing: what the giver thinks happened.');
  // The twist is part of the truth — written with it, so nothing later can contradict it.
  // The giver by name is still the giver — said so, so the leads don't make them their own informant.
  const twistWho = samePerson(personKey(o.giverName ?? ''), str(r.twistWho)) ? 'the giver' : str(r.twistWho), twist = str(r.twist);
  if (o.twist && (!twistWho || !twist)) gaps.push('This quest has a twist: "twistWho" (the giver, or the person the party will go to for help) and "twist" (what they really are or did).');
  if (!stakes) gaps.push('"stakes" is missing.');
  if (!wants) gaps.push('"wants" is missing.');
  else if (shape !== 'escort' && shape !== 'recover' && ERRAND.test(wants)) gaps.push(`"wants" is an errand ("${wants.match(ERRAND)![0]}"): ask the party for the part only they can do — the danger, the outsider's eyes, the skill the giver lacks. The giver's people do their own work.`);
  let offer = parseReward(str(r.offer)).coin, canPay = parseReward(str(r.canPay)).coin;
  // A reward already promised (a missive's) is what they offered: the plan can only add headroom above it.
  if (o.promised) { offer = o.promised; if (!canPay || coinCp(canPay) < coinCp(offer)) canPay = offer; }
  if (!offer || !canPay) gaps.push('"offer" and "canPay" must be amounts like "15 gp".');
  else {
    if (coinCp(canPay) < coinCp(offer)) gaps.push('"canPay" is the most they could pay — it can\'t be less than "offer".');
    if (!o.promised && coinCp(canPay) > o.payCapGp * 100) gaps.push(`"canPay" is more than this giver could have — at most ${o.payCapGp} gp.`);
    else if (coinCp(canPay) > 2 * coinCp(offer)) gaps.push(`"canPay" is the most they could scrape together on top of "offer" — no more than double it (${offer.amount * 2} ${offer.denom}).`);
  }
  const s = (r.site ?? null) as Record<string, unknown> | null;
  const site = s && str(s.name) ? { name: str(s.name), brief: str(s.brief), hint: str(s.hint) } : undefined;
  if (o.size === 'large' && !site) gaps.push('A large quest needs "site": where it comes to a head.');
  // A quest tied to a wilderness site is large because of it: that's where it comes to a head (autoplay 2026-11-23: the
  // model made up a building in town instead, and the site the quest was tied to went unused).
  if (site && o.ownSite && nameKey(site.name) !== nameKey(o.ownSite)) gaps.push(`This quest comes to a head at ${o.ownSite}: "site" is that place, by that name.`);
  if (site && believes && nameKey(believes).includes(nameKey(site.name))) gaps.push(`The giver must not know where it comes to a head — "giverBelieves" names ${site.name}.`);
  const v = (r.villain ?? null) as Record<string, unknown> | null;
  const villain = v && str(v.name) ? { name: str(v.name), what: str(v.what), canFight: v.canFight !== false } : undefined;
  // No twist rolled: the one who asks is not the one behind it (that's a twist, and a twist is the engine's call).
  if (!o.twist && villain && samePerson(personKey(o.giverName ?? ''), villain.name)) gaps.push('No twist in this quest: the giver is not the one behind it.');
  const bad = vague([truth, believes, stakes, wants, site?.brief ?? '', villain?.what ?? '']);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  if (gaps.length) return gaps.join(' ');
  return { truth, giverBelieves: believes, ...(o.twist ? { twistWho, twist } : {}), stakes, wants, offer: offer!, canPay: canPay!, ...(site ? { site } : {}), ...(villain ? { villain } : {}) };
}

export interface Phases { hook: string; leads: Array<QuestLead & { inTown: boolean; hint: string }>; setback?: QuestPlan['setback']; resolution: QuestPlan['resolution'] }
type PhaseRules = { size: QuestSize; twist: boolean; site?: { name: string }; questName: string; giverName?: string; twistWho?: string; twistText?: string };
type Checked<T> = T | string;

/** The hook and leads, checked: leads of different kinds so no single clue holds the quest up, the site reachable by
 * more than one of them. Repaired where the engine can (a second lead of a kind dropped, a fourth cut). */
export function checkLeads(raw: unknown, p: PhaseRules): Checked<Pick<Phases, 'hook' | 'leads'>> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  const hook = str(r.hook);
  if (!hook) gaps.push('"hook" is missing.');
  const seen = new Set<string>();
  const leads = (Array.isArray(r.leads) ? r.leads : []).map(x => {
    const l = (x ?? {}) as Record<string, unknown>;
    return { kind: str(l.kind).toLowerCase() as LeadKind, who: str(l.who), where: str(l.where), tells: str(l.tells), inTown: l.inTown === true, hint: str(l.hint) };
  }).filter(l => !LEAD_KINDS.includes(l.kind) || (!seen.has(l.kind) && seen.add(l.kind)));
  if (p.size !== 'small') {
    if (leads.some(l => !LEAD_KINDS.includes(l.kind))) gaps.push('Every lead\'s "kind" is "trace", "witness" or "informant".');
    if (leads.length < 2) gaps.push(`Write 2 or 3 leads, each a different kind (got ${leads.length}).`);
    if (leads.some(l => l.tells && (l.tells.split(/\s+/).length < 3 || [l.where, p.site?.name ?? ''].some(n => n && nameKey(l.tells) === nameKey(n))))) gaps.push('Every lead\'s "tells" is a sentence: what the party learns from it, not just a place name.');
    // The giver already told the party what they know: a lead is someone else.
    const giver = personKey(p.giverName ?? '');
    if (leads.some(l => l.kind !== 'trace' && samePerson(giver, l.who))) gaps.push(`${p.giverName} is the giver, who has already told the party all they know — every witness and informant is someone else.`);
    if (leads.some(l => !l.who || !l.where || !l.tells || /^(n\/?a|none|nothing|unknown)$/i.test(l.who))) gaps.push('Every lead needs "who", "where" and "tells" — a real person or thing, never "N/A".');
    // The twist's person is someone the party goes to for help: one of the leads.
    const tw = nameKey(p.twistWho ?? '');
    if (tw && !tw.includes('giver') && !leads.some(l => nameKey(l.who).includes(tw) || tw.includes(nameKey(l.who)))) gaps.push(`${p.twistWho} must be one of the leads — the one the party will trust.`);
    if (p.site) {
      const key = nameKey(p.site.name);
      // Asked for two; one is enough to hold — the others may point at who, not where (the narrator lights the site by RUMOR).
      if (!leads.some(l => nameKey(`${l.where} ${l.tells}`).includes(key))) gaps.push(`At least one lead must lead the party to ${p.site.name}, by that name.`);
      // Someone to talk to is met on the way there, not inside it.
      if (leads.some(l => l.kind !== 'trace' && nameKey(l.where).includes(key))) gaps.push(`A witness or informant is found somewhere the party can reach before ${p.site.name} — never inside it.`);
    }
  }
  const bad = vague([hook, ...leads.flatMap(l => [l.who, l.tells])]);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  return gaps.length ? gaps.join(' ') : { hook, leads: p.size === 'small' ? [] : leads.slice(0, 3) };
}

/** The setback, checked: a twist on someone the party trusts with its clue placed first, and a choice where every
 * option costs something — about an outcome, never tactics. */
export function checkSetback(raw: unknown, p: PhaseRules): Checked<QuestPlan['setback'] | undefined> {
  if (p.size === 'small') return undefined;
  const sb = (raw ?? {}) as Record<string, unknown>;
  const c = (sb.choice ?? null) as Record<string, unknown> | null;
  const options = (Array.isArray(c?.options) ? c!.options : []).map(x => ({ choice: str((x as Record<string, unknown>)?.choice), cost: str((x as Record<string, unknown>)?.cost) }));
  const setback = { ...(p.twistWho ? { twistWho: p.twistWho, twist: p.twistText ?? '', clue: str(sb.clue) } : {}), choice: { question: str(c?.question), options } };
  const gaps: string[] = [];
  if (p.twistWho && !setback.clue) gaps.push('"clue" is missing: something the party finds before the twist that makes it fair.');
  if (p.twistWho && setback.clue && nameKey(setback.clue) === nameKey(setback.twist ?? '')) gaps.push('The "clue" hints at the twist; it is not the twist itself.');
  if (p.twistWho && sentences(setback.clue ?? '') > 2) gaps.push('The "clue" is one thing the party notices — 1 or 2 sentences.');
  if (!setback.choice.question) gaps.push('The hard choice needs a "question".');
  else if (/^\s*how\b|\bhow (will|would|do|does|should|can|could) (you|the party|they|we)\b/i.test(setback.choice.question)) gaps.push('The hard choice is about an outcome — who pays, who goes free, what is given up — never how to do something.');
  else if (!/\bor\b/i.test(setback.choice.question) && !/^\s*(who|whom|which)\b/i.test(setback.choice.question)) gaps.push('Ask the hard choice so it names what is at stake: "Do you … or …?" or "Who …?" — never just "what will you do?".');
  if (options.length < 2 || options.length > 3 || options.some(o => !o.choice || !o.cost)) gaps.push('The hard choice needs 2 or 3 options, each with a "cost".');
  const bad = vague([setback.twist ?? '', setback.clue ?? '', setback.choice.question]);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  return gaps.length ? gaps.join(' ') : setback;
}

/** The resolution, checked: a memory and a loose end. What comes after the quest is its questline's (quests/checker.ts). */
export function checkResolution(raw: unknown, _p: PhaseRules): Checked<QuestPlan['resolution']> {
  const res = (raw ?? {}) as Record<string, unknown>;
  const le = (res.looseEnd ?? {}) as Record<string, unknown>;
  const resolution = {
    remembered: str(res.remembered),
    looseEnd: { name: str(le.name), description: str(le.description), needsVillainFree: le.needsVillainFree === true },
  };
  const gaps: string[] = [];
  if (!resolution.remembered) gaps.push('"remembered" is missing.');
  if (!resolution.looseEnd.name || !resolution.looseEnd.description) gaps.push('"looseEnd" needs a name and a description.');
  else if (/\b(revenge|vengeance|vendetta|grudge|retaliat\w*|vows?)\b/i.test(`${resolution.looseEnd.name} ${resolution.looseEnd.description}`)) gaps.push('"looseEnd" is never just revenge — it is something unfinished in the truth itself: who else was in on it, where what was taken went, what they were working toward.');
  const bad = vague([resolution.remembered, resolution.looseEnd.description]);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  return gaps.length ? gaps.join(' ') : resolution;
}

/** All three parts at once (`{ hook, leads, setback, resolution }`) — the shape the parts are kept in. */
export function checkPhases(raw: unknown, p: PhaseRules): Phases | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const leads = checkLeads(r, p);
  const setback = checkSetback(r.setback, p);
  const resolution = checkResolution(r.resolution, p);
  const gaps = [leads, setback, resolution].filter((x): x is string => typeof x === 'string');
  if (gaps.length) return gaps.join(' ');
  return { ...(leads as Pick<Phases, 'hook' | 'leads'>), ...(setback ? { setback: setback as QuestPlan['setback'] } : {}), resolution: resolution as QuestPlan['resolution'] };
}

// ── Placing it in the world ───────────────────────────────────────────────────────────────────────────────────

/** The site and every lead's place onto the map — an existing place by name, a new one hidden (lit only when someone
 * tells the party, RUMOR) inside the town or out along its hint — and every witness and informant into an NPC who
 * knows their piece. Mutates `plan` with the slugs. */
async function placePlan(cid: string, plan: QuestPlan, phases: Phases, site: Premise['site'], town: string | undefined, questName: string, near?: Hex): Promise<void> {
  const newProfiles: Array<[string, string]> = [];
  const placeOf = await (async () => {
    const names = [...new Set([...(site ? [site.name] : []), ...phases.leads.map(l => l.where)])];
    return new Map(await Promise.all(names.map(async n => [n, await resolveLocationSlug(cid, n)] as const)));
  })();
  // A new lead place in the town is asked first whether it's a point of interest: one gets a street spot, not a house,
  // and stays hidden until the party hears of it or walks near it.
  const known = (await readWorldMap(cid))?.locations ?? {};
  const fresh = town ? [...new Map(phases.leads.filter(l => l.inTown && !known[placeOf.get(l.where)!]).map(l => [l.where, l])).values()] : [];
  const poiOf = new Map((await poiMarks(fresh.map(l => ({ name: l.where, description: l.tells })))).map((m, i) => [fresh[i]!.where, m]));
  await updateWorldMap(cid, map => {
    // No town (a quest taken out in the wilds): around the quest's own place, never the map's origin (autoplay 2026-11-23).
    const from = (town && map.locations[town]?.hex) || near || { q: 0, r: 0 };
    const hidden = (slug: string, name: string, hint: string) => {
      map.locations[slug] = { name, hex: hintedHex(map, from, hint || undefined, slug), kind: 'site', known: false, revealed: false, concealed: true, addedInPlay: true, aliases: [] };
    };
    if (site) {
      const slug = placeOf.get(site.name)!;
      if (!map.locations[slug]) { hidden(slug, site.name, site.hint); newProfiles.push([slug, `# ${site.name}\n\n## DM Notes\n**Kind:** site\n${site.brief}\n`]); }
      plan.site = { slug, name: map.locations[slug]!.name, brief: site.brief };
    }
    for (const l of phases.leads) {
      const slug = placeOf.get(l.where)!;
      if (!map.locations[slug]) {
        const poi = poiOf.get(l.where) ?? null;
        if (l.inTown && town) addPlacesInside(map, town, [{ slug, name: l.where, poi, ...(poi ? { concealed: true } : {}) }]);
        else hidden(slug, l.where, l.hint);
        newProfiles.push([slug, `# ${l.where}\n\n## DM Notes\n**Kind:** place${l.inTown && town ? ` | **In:** [[${town}]]` : ''}\n`]);
      }
    }
  });
  plan.leads = phases.leads.map(({ inTown: _inTown, hint: _hint, ...l }) => ({ ...l, place: placeOf.get(l.where)! }));
  const npcs = new Set(await listEntitySlugs(cid, 'npc'));
  for (const l of plan.leads) {
    if (l.kind === 'trace') continue;
    l.npc = toSlug(l.who);
    if (!npcs.has(l.npc)) { npcs.add(l.npc); await writeEntityPart(cid, 'npc', l.npc, 'profile', `# ${l.who}\n\n**Found at:** [[${l.place}]]\n`); }
    await updateEntityPart(cid, 'npc', l.npc, 'background', cur => `${cur.trimEnd() || '## What they know'}\n- (DM eyes only) Can tell the party, about "${questName}": ${l.tells}\n`);
  }
  await Promise.all(newProfiles.map(([slug, md]) => readEntity(cid, 'location', slug).then(had => had ? null : writeEntityPart(cid, 'location', slug, 'profile', md))));

}

// ── The pass itself ───────────────────────────────────────────────────────────────────────────────────────────

export interface PassInput {
  quest: Pick<Quest, 'name' | 'description'>;
  giver: string; town: string; townName: string; known: string[];
  sites: Array<{ name: string; brief: string }>;
  /** The wilderness site the quest is tied to, by name — its site has to be that place (planTypes.ts ownSiteOf). */
  ownSite?: string;
  size: QuestSize; twist: boolean; level: number;
  shape: QuestShape; goals: string[]; questlineGoals: string[];
  /** The questline's quests before this one, and how each went. */
  earlier?: string;
  /** A reward already agreed for the questline (a missive's) — the giver's offer. */
  promised?: QuestReward;
  /** World events already written for this quest — decided. */
  scheduled?: string;
}

/** The two model passes, each checked by the engine with one retry: the truth, then the parts written from it.
 * Null when either is still unusable after its retry. */
export async function writePasses(a: StoryProviderAdapter, i: PassInput): Promise<{ premise: Premise; phases: Phases } | null> {
  const payCapGp = PAY_CAP_GP_PER_LEVEL[i.size] * i.level;
  const giverName = i.giver.match(/^#\s*(.+)$/m)?.[1]?.trim() ?? '';
  const premise = await focused('quest premise', a, () => {}, premisePrompt({
    quest: { name: i.quest.name, description: i.quest.description, ...(i.promised ? { reward: i.promised.text } : {}) },
    giver: i.giver, town: i.town, size: i.size, twist: i.twist, level: i.level, sites: i.sites, payCapGp,
    shape: i.shape, goals: i.goals, questlineGoals: i.questlineGoals, ...(i.earlier ? { earlier: i.earlier } : {}),
    ...(i.scheduled ? { scheduled: i.scheduled } : {}),
  }), raw => checkPremise(raw, { size: i.size, shape: i.shape, payCapGp, twist: i.twist, giverName, ...(i.promised?.coin ? { promised: i.promised.coin } : {}), ...(i.ownSite ? { ownSite: i.ownSite } : {}) }), 3);
  if (!premise) return null;
  const input: PhasesInput = {
    quest: i.quest, townName: i.townName, known: i.known, giverName, goals: i.goals,
    plan: { size: i.size, shape: i.shape, twist: i.twist, ...(premise.twistWho ? { twistWho: premise.twistWho, twistText: premise.twist! } : {}), truth: premise.truth, stakes: premise.stakes, wants: premise.wants, ...(premise.site ? { site: { slug: '', ...premise.site } } : {}), ...(premise.villain ? { villain: premise.villain } : {}) },
  };
  const rules: PhaseRules = { size: i.size, twist: i.twist, questName: i.quest.name, giverName, ...(premise.site ? { site: premise.site } : {}), ...(premise.twistWho ? { twistWho: premise.twistWho, twistText: premise.twist! } : {}) };
  const leads = await focused('quest leads', a, () => {}, phasesPrompt(input, 'leads'), raw => checkLeads(raw, rules), 3);
  if (!leads) return null;
  const setback = i.size === 'small' ? undefined : await focused('quest setback', a, () => {}, phasesPrompt(input, 'setback', { leads: leads.leads }), raw => checkSetback(raw, rules) ?? null, 3);
  if (setback === null) return null;
  const said = setback && [setback.twist && `Twist (${setback.twistWho}): ${setback.twist} Clue first: ${setback.clue}`, `Choice: ${setback.choice.question}`].filter(Boolean).join('\n');
  const resolution = await focused('quest resolution', a, () => {}, phasesPrompt(input, 'resolution', { leads: leads.leads, ...(said ? { setback: said } : {}) }), raw => checkResolution(raw, rules), 3);
  if (!resolution) return null;
  return { premise, phases: { ...leads, ...(setback ? { setback } : {}), resolution } };
}

const inFlight = new Set<string>();

/** A questline's quests before `questId`, and how each went — its last note, else what it asked. */
async function questlineSoFar(cid: string, line: Questline, questId: string): Promise<Array<{ name: string; status: string; how: string }>> {
  const quests = await readQuestsById(cid, line.questIds.filter(id => id !== questId));
  return quests.map(q => ({ name: q.name, status: q.status, how: q.log.at(-1)?.text ?? q.description }));
}

/** Context the two prompts are written from: who asked, the town, nearby sites and who's already in town. */
async function gather(cid: string, quest: Quest, tracks: GroupColor[] | null) {
  const map = await readWorldMap(cid);
  const town = (map && (settlementOf(map, quest.relatedLocation ?? null) ?? trackTown(map, await groupTrack(cid, tracks)))) ?? undefined;
  const chars = (await listCharacters(cid)).filter(c => !c.deathState);
  const level = chars.length ? Math.max(1, Math.round(chars.reduce((n, c) => n + (c.level ?? 1), 0) / chars.length)) : 1;
  const giver = quest.relatedNpc ? (await readEntity(cid, 'npc', quest.relatedNpc, ['profile', 'background']))?.slice(0, 1500) ?? '' : '';
  const townMd = town ? (await readEntity(cid, 'location', town, ['profile']))?.slice(0, 1200) ?? '' : '';
  const sites = map ? await Promise.all(candidateSites(map, town, quest.relatedLocation).map(async s => ({
    name: map.locations[s]!.name, brief: ((await readEntity(cid, 'location', s, ['profile'])) ?? '').replace(/^#.*\n/, '').replace(/\s+/g, ' ').trim().slice(0, 200),
  }))) : [];
  const inside = map && town ? Object.entries(map.locations).filter(([, l]) => l.parent === town) : [];
  const people = new Set<string>(quest.relatedNpc ? [quest.relatedNpc] : []);
  for (const [slug] of inside) for (const m of ((await readEntity(cid, 'location', slug, ['profile'])) ?? '').matchAll(/\[\[([a-z0-9-]+)\]\]/g)) if (m[1] !== town) people.add(m[1]!);
  const known = [...inside.map(([, l]) => `${l.name} (a place)`), ...[...people].slice(0, 12).map(p => `${p.replace(/-/g, ' ')} (a person)`)];
  return { map, town, townName: (town && map?.locations[town]?.name) || '', level, giver, townMd, sites, known, heroes: chars.map(c => c.name) };
}

/** Plans a quest the party just took. Never throws, never blocks play: on any failure the quest simply stays
 * unplanned and plays as quests always have. `adapter` is the questGeneration model unless a test hands one in.
 * Then, from the plan: its world events (storyEvents/write.ts) and who a notice's poster really is (missives.ts
 * fleshOutPoster — invented freely when the plan failed), so the giver's story and the plan's truth are one story. */
export async function planQuest(cid: string, questId: string, tracks: GroupColor[] | null, adapter?: StoryProviderAdapter): Promise<QuestPlan | null> {
  const plan = await writeQuestPlan(cid, questId, tracks, adapter);
  const [quest] = await readQuestsById(cid, [questId]);
  await Promise.all([plan && writeStoryEvents(cid, questId, adapter), fleshOutPoster(cid, quest?.relatedNpc, plan)]);
  return plan;
}

async function writeQuestPlan(cid: string, questId: string, tracks: GroupColor[] | null, adapter?: StoryProviderAdapter): Promise<QuestPlan | null> {
  const key = `${cid}:${questId}`;
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  try {
    if (await readPlan(cid, questId)) return null;
    const [quest] = await readQuestsById(cid, [questId]);
    if (!quest || quest.status !== 'open' || quest.sourceDungeonId || isDungeonQuest(quest)) return null;
    const line = await readQuestline(cid, quest.questlineId);
    const starting = !line || line.status === 'dormant';
    const g = await gather(cid, quest, tracks);
    const base = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
    const a: StoryProviderAdapter = adapter ?? { ...base, stream: p => planningStream(cid, 'questPlan', `Planning "${quest.name}"`, base, p) };
    // What it's for, first: the goals everything after is written towards (docs/QUESTLINES.md).
    const before = line && !starting ? await questlineSoFar(cid, line, questId) : [];
    const goals = await writeGoals(a, {
      quest, giver: g.giver, town: g.townMd,
      ...(line && !starting ? { questline: { name: line.name, goals: line.goals.map(x => x.text), quests: before } } : {}),
      ...(line?.hook ? { outline: line.hook.outline } : {}),
      ...(quest.goals.length ? { fixed: quest.goals.map(x => x.text) } : {}),
    }, { starting, heroes: g.heroes, ...(quest.goals.length ? { fixed: quest.goals.map(x => x.text) } : {}) });
    if (!goals) return null;
    const size = sizeFor(quest, g.map, goals.needs), twist = twistFor(size, key);
    const questlineGoals = goals.questline?.goals ?? line?.goals.map(x => x.text) ?? [];
    const own = ownSiteOf(quest, g.map);
    const scheduled = await scheduledFor(cid, questId, g.map ?? null);
    const passes = await writePasses(a, {
      quest, giver: g.giver, town: g.townMd, townName: g.townName, known: g.known, sites: g.sites, size, twist, level: g.level,
      ...(own && g.map ? { ownSite: g.map.locations[own]!.name } : {}),
      shape: goals.shape, goals: goals.goals, questlineGoals,
      ...(before.length ? { earlier: before.map(q => `- ${q.name} (${q.status}): ${q.how}`).join('\n') } : {}),
      ...(line?.reward ? { promised: line.reward } : {}),
      ...(scheduled ? { scheduled } : {}),
    });
    if (!passes) return null;
    const { premise, phases } = passes;
    const plan: QuestPlan = {
      questId, size, shape: goals.shape, twist, level: g.level, ...(g.town ? { town: g.town } : {}), ...(quest.relatedNpc ? { giver: quest.relatedNpc } : {}),
      truth: premise.truth, ...(premise.giverBelieves ? { giverBelieves: premise.giverBelieves } : {}), hook: phases.hook, stakes: premise.stakes, wants: premise.wants, offer: premise.offer, canPay: premise.canPay,
      ...(premise.villain ? { villain: premise.villain } : {}), leads: [], ...(phases.setback ? { setback: phases.setback } : {}),
      resolution: phases.resolution, stage: size === 'small' ? 'resolution' : 'investigation',
    };
    await placePlan(cid, plan, phases, premise.site, g.town, quest.name, quest.relatedLocation ? g.map?.locations[quest.relatedLocation]?.hex : undefined);
    // A site the party already knows is a quest already past its investigation.
    const map = await readWorldMap(cid);
    if (plan.site && map?.locations[plan.site.slug]?.revealed) plan.stage = 'climax';
    await writePlan(cid, plan);
    // The quest's goals onto it; a questline just starting gets its own, its name and its purse. The giver's opening
    // offer is what the hand-in pays, unless a reward was already agreed (a missive's).
    const [fresh] = await readQuestsById(cid, [questId]);
    if (fresh && !fresh.goals.length) await upsertQuests(cid, [{ ...fresh, goals: goals.goals.map((text, i) => ({ id: `g${i + 1}`, text, ...(goals.tasks[i] && goals.tasks[i] !== text ? { task: goals.tasks[i] } : {}), status: 'open' as const })) }]);
    const current = line ?? { id: quest.questlineId, name: quest.name, status: 'dormant' as const, goals: [], questIds: [questId], source: 'generated' as const };
    await upsertQuestlines(cid, [{
      ...current,
      ...(goals.questline ? { name: goals.questline.name, goals: goals.questline.goals.map((text, i) => ({ id: `lg${i + 1}`, text, status: 'open' as const })), status: 'active' as const } : {}),
      ...(current.reward ? {} : { reward: { text: `${plan.offer.amount} ${plan.offer.denom}`, coin: plan.offer } }),
      ...(current.canPay ? {} : { canPay: plan.canPay }),
    }]);
    await emitQuests(cid);
    console.log(`[quest-plan] ${quest.name}: ${goals.shape}, ${size}${twist ? ' + twist' : ''}, ${plan.leads.length} leads${plan.site ? `, site ${plan.site.name}` : ''} — ${goals.goals.join(' · ')}`);
    return plan;
  } catch (err) {
    logError('quests/plan', err);
    return null;
  } finally {
    inFlight.delete(key);
  }
}

