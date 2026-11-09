// Planning VDM, in the background, the moment the party takes a quest: its plan (quests/planTypes.ts). Two focused
// calls, each checked by the engine with one retry naming every gap (utils/llmJson.ts focused) — the truth first,
// then the parts of the adventure written from it — then the engine places what they named: leads and the site go
// on the map hidden until someone tells the party (RUMOR), new people get a profile and what they know.
// Structure is the engine's (size, twist, which sites are near); the model only writes what fills it.
import type { GroupColor, Quest } from 'shared';
import { trackTown } from 'shared';
import { getConfig, listCharacters, listEntitySlugs, readCampaignFile, readEntity, readQuestsById, readWorldMap, resolveLocationSlug, updateEntityPart, updateWorldMap, upsertQuests, writeCampaignFile, writeEntityPart } from '@/storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { planningStream } from '@/planningProgress.ts';
import { placeAsObject } from '@/clearProse.ts';
import { parseReward } from '@/missives.ts';
import { addPlacesInside, hintedHex, settlementOf } from '@/worldMap.ts';
import { groupTrack } from '@/partyGroups.ts';
import { logError } from '@/logger.ts';
import { toSlug } from '@/combat/dice.ts';
import { premisePrompt, phasesPrompt, type PhasesInput } from './planPrompts.ts';
import { LEAD_KINDS, PAY_CAP_GP_PER_LEVEL, QUEST_SHAPES, type QuestShape, candidateSites, coinCp, sizeFor, twistFor, type Coin, type LeadKind, type QuestLead, type QuestPlan, type QuestSize } from './planTypes.ts';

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
const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/^\s*the\s+/, '').replace(/\s+/g, ' ').trim();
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

export interface Premise { shape: QuestShape; truth: string; giverBelieves: string; twistWho?: string; twist?: string; stakes: string; wants: string; offer: Coin; canPay: Coin; site?: { name: string; brief: string; hint: string }; villain?: QuestPlan['villain'] }

/** The truth pass, checked: a real truth, a reward the giver could pay, a site for a large quest. Gaps come back as one string. */
export function checkPremise(raw: unknown, o: { size: QuestSize; payCapGp: number; promised?: Coin; twist?: boolean; giverName?: string }): Premise | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  const truth = str(r.truth), stakes = str(r.stakes), wants = str(r.wants);
  const believes = str(r.giverBelieves);
  const shape = str(r.shape).toLowerCase() as QuestShape;
  if (!QUEST_SHAPES.includes(shape)) gaps.push(`"shape" must be one of: ${QUEST_SHAPES.join(', ')}.`);
  else if ((shape === 'escort' || shape === 'defend') && ALREADY_DONE.test(`${truth} ${believes}`)) gaps.push(`This is a ${shape} quest, so it looks ahead: nothing has been stolen or taken yet ("${`${truth} ${believes}`.match(ALREADY_DONE)![0]}"). Write "truth" as the danger still to come — who or what ${shape === 'escort' ? 'waits on the way' : 'is coming'}, why, and where — and "giverBelieves" as what the giver wrongly thinks that danger is.`);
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
  if (site && believes && nameKey(believes).includes(nameKey(site.name))) gaps.push(`The giver must not know where it comes to a head — "giverBelieves" names ${site.name}.`);
  const v = (r.villain ?? null) as Record<string, unknown> | null;
  const villain = v && str(v.name) ? { name: str(v.name), what: str(v.what), canFight: v.canFight !== false } : undefined;
  // No twist rolled: the one who asks is not the one behind it (that's a twist, and a twist is the engine's call).
  if (!o.twist && villain && samePerson(personKey(o.giverName ?? ''), villain.name)) gaps.push('No twist in this quest: the giver is not the one behind it.');
  const bad = vague([truth, believes, stakes, wants, site?.brief ?? '', villain?.what ?? '']);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  if (gaps.length) return gaps.join(' ');
  return { shape, truth, giverBelieves: believes, ...(o.twist ? { twistWho, twist } : {}), stakes, wants, offer: offer!, canPay: canPay!, ...(site ? { site } : {}), ...(villain ? { villain } : {}) };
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

/** The resolution, checked: a next step that isn't the quest over again, a memory, a loose end. */
export function checkResolution(raw: unknown, p: PhaseRules): Checked<QuestPlan['resolution']> {
  const res = (raw ?? {}) as Record<string, unknown>;
  const next = (res.next ?? {}) as Record<string, unknown>, le = (res.looseEnd ?? {}) as Record<string, unknown>;
  const resolution = {
    next: { name: str(next.name), description: str(next.description) },
    remembered: str(res.remembered),
    looseEnd: { name: str(le.name), description: str(le.description), needsVillainFree: le.needsVillainFree === true },
  };
  const gaps: string[] = [];
  if (!resolution.next.name || !resolution.next.description) gaps.push('"next" needs a name and a description.');
  if (nameKey(resolution.next.name) === nameKey(p.questName)) gaps.push('"next" is what the quest BECOMES — not its own name again.');
  if (!resolution.remembered) gaps.push('"remembered" is missing.');
  if (!resolution.looseEnd.name || !resolution.looseEnd.description) gaps.push('"looseEnd" needs a name and a description.');
  else if (/\b(revenge|vengeance|vendetta|grudge|retaliat\w*|vows?)\b/i.test(`${resolution.looseEnd.name} ${resolution.looseEnd.description}`)) gaps.push('"looseEnd" is never just revenge — it is something unfinished in the truth itself: who else was in on it, where what was taken went, what they were working toward.');
  const bad = vague([resolution.next.description, resolution.remembered, resolution.looseEnd.description]);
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
async function placePlan(cid: string, plan: QuestPlan, phases: Phases, site: Premise['site'], town: string | undefined): Promise<void> {
  const newProfiles: Array<[string, string]> = [];
  const placeOf = await (async () => {
    const names = [...new Set([...(site ? [site.name] : []), ...phases.leads.map(l => l.where)])];
    return new Map(await Promise.all(names.map(async n => [n, await resolveLocationSlug(cid, n)] as const)));
  })();
  await updateWorldMap(cid, map => {
    const from = (town && map.locations[town]?.hex) || { q: 0, r: 0 };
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
        if (l.inTown && town) addPlacesInside(map, town, [{ slug, name: l.where }]);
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
    await updateEntityPart(cid, 'npc', l.npc, 'background', cur => `${cur.trimEnd() || '## What they know'}\n- (DM eyes only) Can tell the party, about "${plan.resolution.next.name}": ${l.tells}\n`);
  }
  await Promise.all(newProfiles.map(([slug, md]) => readEntity(cid, 'location', slug).then(had => had ? null : writeEntityPart(cid, 'location', slug, 'profile', md))));

}

// ── The pass itself ───────────────────────────────────────────────────────────────────────────────────────────

export interface PassInput {
  quest: Pick<Quest, 'name' | 'description' | 'reward'>;
  giver: string; town: string; townName: string; known: string[];
  sites: Array<{ name: string; brief: string }>;
  size: QuestSize; twist: boolean; level: number;
}

/** The two model passes, each checked by the engine with one retry: the truth, then the parts written from it.
 * Null when either is still unusable after its retry. */
export async function writePasses(a: StoryProviderAdapter, i: PassInput): Promise<{ premise: Premise; phases: Phases } | null> {
  const payCapGp = PAY_CAP_GP_PER_LEVEL[i.size] * i.level;
  const giverName = i.giver.match(/^#\s*(.+)$/m)?.[1]?.trim() ?? '';
  const premise = await focused('quest premise', a, () => {}, premisePrompt({
    quest: { name: i.quest.name, description: i.quest.description, ...(i.quest.reward ? { reward: i.quest.reward.text } : {}) },
    giver: i.giver, town: i.town, size: i.size, twist: i.twist, level: i.level, sites: i.sites, payCapGp,
  }), raw => checkPremise(raw, { size: i.size, payCapGp, twist: i.twist, giverName, ...(i.quest.reward?.coin ? { promised: i.quest.reward.coin } : {}) }), 3);
  if (!premise) return null;
  const input: PhasesInput = {
    quest: i.quest, townName: i.townName, known: i.known, giverName,
    plan: { size: i.size, shape: premise.shape, twist: i.twist, ...(premise.twistWho ? { twistWho: premise.twistWho, twistText: premise.twist! } : {}), truth: premise.truth, stakes: premise.stakes, wants: premise.wants, ...(premise.site ? { site: { slug: '', ...premise.site } } : {}), ...(premise.villain ? { villain: premise.villain } : {}) },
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
  return { map, town, townName: (town && map?.locations[town]?.name) || '', level, giver, townMd, sites, known };
}

/** Plans a quest the party just took. Never throws, never blocks play: on any failure the quest simply stays
 * unplanned and plays as quests always have. `adapter` is the questGeneration model unless a test hands one in. */
export async function planQuest(cid: string, questId: string, tracks: GroupColor[] | null, adapter?: StoryProviderAdapter): Promise<QuestPlan | null> {
  const key = `${cid}:${questId}`;
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  try {
    if (await readPlan(cid, questId)) return null;
    const [quest] = await readQuestsById(cid, [questId]);
    if (!quest || quest.status !== 'open' || quest.sourceDungeonId || quest.threadId) return null;
    const g = await gather(cid, quest, tracks);
    const size = sizeFor(quest, g.map, key), twist = twistFor(size, key);
    const base = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
    const a: StoryProviderAdapter = adapter ?? { ...base, stream: p => planningStream(cid, 'questPlan', `Planning "${quest.name}"`, base, p) };
    const passes = await writePasses(a, { quest, giver: g.giver, town: g.townMd, townName: g.townName, known: g.known, sites: g.sites, size, twist, level: g.level });
    if (!passes) return null;
    const { premise, phases } = passes;
    const plan: QuestPlan = {
      questId, size, shape: premise.shape, twist, level: g.level, ...(g.town ? { town: g.town } : {}), ...(quest.relatedNpc ? { giver: quest.relatedNpc } : {}),
      truth: premise.truth, ...(premise.giverBelieves ? { giverBelieves: premise.giverBelieves } : {}), hook: phases.hook, stakes: premise.stakes, wants: premise.wants, offer: premise.offer, canPay: premise.canPay,
      ...(premise.villain ? { villain: premise.villain } : {}), leads: [], ...(phases.setback ? { setback: phases.setback } : {}),
      resolution: phases.resolution, stage: size === 'small' ? 'resolution' : 'investigation', chain: 0,
    };
    await placePlan(cid, plan, phases, premise.site, g.town);
    // A site the party already knows is a quest already past its investigation.
    const map = await readWorldMap(cid);
    if (plan.site && map?.locations[plan.site.slug]?.revealed) plan.stage = 'climax';
    await writePlan(cid, plan);
    // The giver's opening offer becomes the quest's reward, unless one was already promised.
    if (!quest.reward) {
      const [fresh] = await readQuestsById(cid, [questId]);
      if (fresh && !fresh.reward) await upsertQuests(cid, [{ ...fresh, reward: { text: `${plan.offer.amount} ${plan.offer.denom}`, coin: plan.offer } }]);
    }
    console.log(`[quest-plan] ${quest.name}: ${premise.shape}, ${size}${twist ? ' + twist' : ''}, ${plan.leads.length} leads${plan.site ? `, site ${plan.site.name}` : ''}`);
    return plan;
  } catch (err) {
    logError('quests/plan', err);
    return null;
  } finally {
    inFlight.delete(key);
  }
}

