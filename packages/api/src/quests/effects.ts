// The quest tags applied to the quest files and their questlines (docs/QUESTLINES.md), moved out of effects.ts.
// QUEST_ADD opens a quest, and it's planned (quests/plan.ts). QUEST_RESOLVE: its goals are met — its XP is paid and the
// checker decides what its questline does next (quests/checker.ts); QUEST_FAIL the same, failed. QUEST_REWARD haggles
// the questline's pay; QUEST_HANDIN pays it, once the questline is complete and its resolver is here.
import { toSlug } from '@/combat/dice.ts';
import type { GroupColor, Quest, Questline } from 'shared';
import { COIN_VALUE_CP, isDungeonQuest, isOpenLine } from 'shared';
import { dungeonsIn } from '@/state.ts';
import { readManifest, readQuestline, readQuestlines, readQuests, readQuestsById, newQuest, upsertQuestlines, upsertQuests, updateWorldMap, readWorldMap, VISIBLE_QUEST_STATUSES } from '@/storage.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { logTagDebug } from '@/logger.ts';
import { parseReward, spokenCoin } from '@/missives.ts';
import { broadcastWorldMap } from '@/socketHandlers/worldMap.ts';
import { groupTrack, sceneFor } from '@/partyGroups.ts';
import { planQuest } from './plan.ts';
import { freshId, runChecker } from './checker.ts';
import { capReward, handIn, payQuestXp, resolverHere } from './progress.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { onQuestSettled } from '@/storyEvents/engine.ts';
import { learnEvent } from '@/storyEvents/store.ts';
import { whenText } from '@/storyEvents/context.ts';

const QUEST_EFFECTS = ['quest_add', 'quest_update', 'quest_resolve', 'quest_fail', 'quest_reward', 'quest_handin', 'quest_reveal', 'event_learned'] as const;
export type QuestEffect = Extract<TagEffect, { type: (typeof QUEST_EFFECTS)[number] }>;
export const isQuestEffect = (e: TagEffect): e is QuestEffect => (QUEST_EFFECTS as readonly string[]).includes(e.type);

/** A new quest while the group has a travel event in play is that event's hook taken up: the event
 * is done, and its site (unless it's the Nemesis's doing) goes on the map as the quest's
 * destination. Returns the site's slug. */
async function takeEventHook(cid: string, tracks: GroupColor[] | null): Promise<string | undefined> {
  const track = await groupTrack(cid, tracks);
  const site = await updateWorldMap(cid, map => {
    const event = map.events?.[track];
    if (!event) return undefined;
    map.events = { ...map.events, [track]: undefined };
    const place = map.locations[event.anchor];
    if (!place) return undefined;
    place.revealed = true;
    return event.anchor;
  });
  if (site) await broadcastWorldMap(cid);
  return site ?? undefined;
}

export async function applyQuestEffects(cid: string, effects: QuestEffect[], tracks: GroupColor[] | null): Promise<TagEffect[]> {
  // Players' quests plus any hidden hook a tag names — never the whole undiscovered pile.
  const visible = await readQuests(cid, VISIBLE_QUEST_STATUSES);
  const quests = [...visible, ...await readQuestsById(cid, effects.map(e => e.id).filter(id => !visible.some(q => q.id === id)))];
  const today = new Date().toISOString().slice(0, 10);
  // Read once for the whole batch — a live guess should never clobber a better-grounded
  // pre-seeded relatedLocation, and there's no need to re-read per effect for that.
  const manifest = await readManifest(cid);
  const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
  const newQuests: { id: string; name: string }[] = [];
  const payouts: TagEffect[] = [];
  const opened: string[] = [];
  const ended: Array<{ quest: Quest; failed: boolean; how: string }> = [];
  const rewards = new Map<string, Questline['reward']>();
  const handIns: string[] = [];

  for (const effect of effects) {
    if (effect.type === 'quest_add') {
      let add = effect;
      let existing = quests.find(q => q.id === add.id);
      // A hidden quest is its giver's to offer. Someone else offering it (veyr-c1 2026-11-21: Mara handed out Oren's cellar
      // job, so Oren would have paid for it again) gets a quest of their own instead, and the giver keeps theirs.
      // As a slug, like relatedNpc: the talk holds the name as said ("Oren Beck"), and a giver offering their own job
      // read as someone else's made them a copy of it (autoplay 2026-11-23).
      // Who offers it: the giver the effect names (a notice's poster, the one the DM spoke as), else the one being talked
      // with — a notice taken while chatting to a clerk is still its poster's (autoplay 2026-11-23).
      const speaker = add.relatedNpc ? toSlug(add.relatedNpc) : scene?.conversation?.npc ? toSlug(scene.conversation.npc) : undefined;
      if (existing?.status === 'undiscovered' && existing.relatedNpc && speaker && speaker !== existing.relatedNpc) {
        // Taken up again from the same person (autoplay 2026-11-22: three "I'll do it"s made three copies): the copy
        // they already gave is the one, not another.
        const theirs = quests.find(q => q.status === 'open' && q.relatedNpc === speaker && q.name.toLowerCase() === effect.name.toLowerCase());
        if (theirs) {
          logTagDebug(`quest_add "${effect.id}" — ${speaker} already gave "${theirs.id}"`);
          add = { ...effect, id: theirs.id };
          existing = theirs;
        } else {
          logTagDebug(`quest_add "${effect.id}" is ${existing.relatedNpc}'s — ${speaker} gets a quest of their own`);
          add = { type: 'quest_add', id: await freshId(cid, effect.name), name: effect.name, description: effect.description, relatedNpc: speaker, ...(effect.reward ? { reward: effect.reward } : {}) };
          existing = undefined;
        }
      }
      // The giver's hidden job when they already gave it under another name — its notice, the headline in front — is the
      // one they gave (veyr-c3 2026-11-24: Defend the Shelter Claim opened beside Mara's notice, the same words twice).
      const hidden = existing?.status === 'undiscovered' ? existing : undefined;
      const given = hidden && quests.find(q => q.status === 'open' && q.id !== hidden.id && q.relatedNpc === hidden.relatedNpc && sameJob(q.description, hidden.description));
      if (given) { logTagDebug(`quest_add "${hidden.id}" — ${given.relatedNpc} already gave it as "${given.id}"`); add = { ...add, id: given.id }; existing = given; }
      const relatedNpc = existing?.relatedNpc ?? add.relatedNpc;
      const hookSite = existing || add.relatedLocation ? undefined : await takeEventHook(cid, tracks);
      const relatedLocation = existing?.relatedLocation ?? add.relatedLocation ?? hookSite ?? scene?.currentLocation ?? undefined;
      if (existing) {
        if (existing.status !== 'open') opened.push(existing.id);
        existing.status = 'open';
        if (relatedNpc) existing.relatedNpc = relatedNpc;
        if (relatedLocation) existing.relatedLocation = relatedLocation;
        if (add.reward) rewards.set(existing.questlineId, add.reward);
      } else {
        const quest = newQuest({
          id: add.id, name: add.name, description: add.description, status: 'open', log: [], addedAt: today,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}), ...(add.posted ? { posted: add.posted } : {}),
        });
        quests.push(quest);
        if (add.reward) rewards.set(quest.questlineId, add.reward);
        newQuests.push({ id: add.id, name: add.name });
        opened.push(add.id);
      }
    } else if (effect.type === 'quest_reveal') {
      // The giver said what they really need: the log shows the real job from now on (quests/questLog.ts playerQuest).
      const q = quests.find(q => q.id === effect.id);
      if (q?.posted) { delete q.posted; q.log.push({ date: today, text: `What they really need: ${q.description}` }); }
      else logTagDebug(`DROPPED quest_reveal — "${effect.id}" has nothing hidden`);
    } else if (effect.type === 'quest_update') {
      const q = quests.find(q => q.id === effect.id);
      if (q) q.log.push({ date: today, text: effect.entry });
    } else if (effect.type === 'quest_reward') {
      const q = quests.find(q => q.id === effect.id);
      if (q) rewards.set(q.questlineId, parseReward(effect.reward));
      else logTagDebug(`DROPPED quest_reward — no quest "${effect.id}"`);
    } else if (effect.type === 'quest_resolve' || effect.type === 'quest_fail') {
      const q = quests.find(q => q.id === effect.id);
      // A dungeon strand's quest completes on its own facts (dungeon/facts.ts), and a quest that brought the party into
      // a dungeon ends with the strand it opened — a narrator closing either would leave the strand with nobody to move it.
      if (q && (isDungeonQuest(q) || dungeonsIn(cid).some(d => d.questlines?.some(l => l.parentQuestId === q.id && isOpenLine(l))))) { logTagDebug(`DROPPED ${effect.type} — "${effect.id}" is a dungeon's`); continue; }
      if (!q || q.status !== 'open') { logTagDebug(`DROPPED ${effect.type} — no open quest "${effect.id}"`); continue; }
      const failed = effect.type === 'quest_fail';
      q.status = failed ? 'failed' : 'resolved';
      delete q.posted; // an ended quest shows what it really was
      if (failed) q.log.push({ date: today, text: effect.why });
      ended.push({ quest: q, failed, how: failed ? effect.why : q.log.at(-1)?.text ?? '' });
    } else if (effect.type === 'quest_handin') {
      handIns.push(quests.find(q => q.id === effect.id)?.questlineId ?? effect.id);
    } else if (effect.type === 'event_learned') {
      // The party knows when and where its world event is: the quest log shows it (storyEvents/context.ts whenText).
      const learned = await learnEvent(cid, effect.id);
      const q = learned?.linkedQuest && quests.find(x => x.id === learned.linkedQuest);
      if (q && learned) q.when = whenText(learned, await readWorldMap(cid));
      else logTagDebug(`DROPPED event_learned — no pending event "${effect.id}" on a quest`);
    }
  }

  await upsertQuests(cid, quests);
  // A haggled or agreed reward is the questline's — never past what its giver could pay (quests/progress.ts capReward).
  for (const [id, reward] of rewards) {
    const line = await readQuestline(cid, id);
    if (!line || !reward || line.reward?.paid) { logTagDebug(`DROPPED reward — no unpaid questline "${id}"`); continue; }
    let set = reward;
    if (line.canPay && set.coin) {
      const { coin, capped } = capReward({ canPay: line.canPay }, set.coin);
      if (capped) { set = { text: `${coin.amount} ${coin.denom}`, coin }; logTagDebug(`CAPPED reward on "${id}" at ${coin.amount} ${coin.denom} — all the giver has`); }
    }
    await upsertQuestlines(cid, [{ ...line, reward: set }]);
  }
  for (const id of handIns) {
    const line = await readQuestline(cid, id);
    if (line?.status !== 'complete') { logTagDebug(`DROPPED quest_handin — "${id}" is ${line ? line.status : 'no questline'}, not complete`); continue; }
    if (!resolverHere(line, scene)) { logTagDebug(`DROPPED quest_handin — ${line.resolver?.id} isn't here`); continue; }
    payouts.push(...await handIn(cid, line, tracks));
  }
  // Taken: planned in the background. Done or failed: its XP, then the checker on its questline.
  for (const id of opened) void planQuest(cid, id, tracks);
  for (const e of ended) {
    if (!e.failed) await payQuestXp(cid, e.quest, tracks);
    void runChecker(cid, e.quest.id, { failed: e.failed, how: e.how });
    // Its pending world events are cancelled; anything waiting on how it ended fires (storyEvents/engine.ts).
    void onQuestSettled(cid, e.quest.id);
  }
  await emitQuests(cid, newQuests);
  return payouts;
}

/** Two quest texts for one job: the same words once a notice's headline ("GATE — ") is off the front. */
const sameJob = (a: string, b: string) => {
  const words = (d: string) => d.replace(/^[^a-z—]{2,40}—\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return words(a) === words(b);
};

const ABBR = { platinum: 'pp', gold: 'gp', electrum: 'ep', silver: 'sp', bronze: 'cp' } as const;

/** Backup for QUEST_REWARD: in a talk with the giver of an open quest, the price they last said out loud is its agreed
 * pay — when the quest has none yet, or this reply names a new one (autoplay 2026-11-24: "you can get fifty gold
 * pieces", haggled, never tagged). `lines` are the recent chat and this reply, each with who spoke it. Null when a
 * QUEST_REWARD came with the reply, the giver named no price, or it's already the agreed one. */
export async function rewardFromSpeech(cid: string, effects: TagEffect[], lines: Array<{ speaker?: string | undefined; text: string }>, tracks: GroupColor[] | null): Promise<TagEffect | null> {
  if (effects.some(e => e.type === 'quest_reward')) return null;
  const manifest = await readManifest(cid);
  const giver = manifest && (await sceneFor(cid, manifest, tracks)).conversation?.npc;
  if (!giver) return null;
  const theirs = (await readQuests(cid, ['open'])).filter(q => q.relatedNpc === toSlug(giver));
  if (theirs.length !== 1) return null; // none, or which one isn't clear
  const quest = theirs[0]!, line = await readQuestline(cid, quest.questlineId);
  if (line?.reward?.paid) return null;
  // Their own words only: what they say aloud, not the player's counter-offer.
  const said = lines.map((l, i) => ({ i, coin: l.speaker && toSlug(l.speaker) === toSlug(giver) ? spokenCoin([...l.text.matchAll(/["“]([^"”]+)["”]/g)].map(m => m[1]).join(' ') || l.text.replace(/\[\[[^\]]*\]\]/g, '')) : null }))
    .filter((x): x is { i: number; coin: NonNullable<ReturnType<typeof spokenCoin>> } => !!x.coin);
  const last = said.at(-1);
  if (!last) return null;
  const agreed = line?.reward?.coin;
  if (agreed && agreed.denom === last.coin.denom && agreed.amount === last.coin.amount) return null;
  if (agreed && last.i !== lines.length - 1) return null; // a new price only when this reply names it
  logTagDebug(`quest_reward backup — ${giver} said ${last.coin.amount} ${last.coin.denom} for "${quest.name}"`);
  return { type: 'quest_reward', id: quest.id, reward: `${last.coin.amount}${ABBR[last.coin.denom]}` };
}

/** A line that says the job is done and asks for the pay ("the roof's mended — may I have the 12 gold you promised?"). */
const ASKS_PAY = /\b(?:pay|payment|paid|reward|gold|silver|coins?|owe|owed|promised|fee|wages?)\b/i;
/** A line that only asks — what the job is, what it pays — and takes nothing on: no job opens on it, whatever the
 * narration tagged (narrator-probe: "what's the job, and what does it pay?" opened it 2 runs in 5). */
export const onlyAsks = (said: string) => said.includes('?') && !/\b(?:i['’]?ll|i will|i can|i['’]?m in|we['’]?ll|we will|count me in|deal|agreed|yes|sure|happy to|glad to|accept)\b/i.test(said);
const SAYS_DONE = /\b(?:done|finished|mended|fixed|repaired|complete|completed|dealt with|taken care of|back|did it|handled|cleared|found)\b/i;

/** Backup for QUEST_HANDIN: the player tells the one a finished job is owed by that it's done and asks for the pay, and
 * the reply handed nothing in (autoplay 2026-11-24: "Mara, the roof's mended — the 12 gold you promised?" answered with
 * a nod). The hand-in pays the agreed reward. Null unless exactly one such job is owed by someone here. */
export async function handInFromAsk(cid: string, said: string, effects: TagEffect[], tracks: GroupColor[] | null): Promise<TagEffect | null> {
  if (!said || effects.some(e => e.type === 'quest_handin') || !ASKS_PAY.test(said) || !SAYS_DONE.test(said)) return null;
  const manifest = await readManifest(cid);
  const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
  const owed = (await readQuestlines(cid, ['complete'])).filter(l => !l.reward?.paid && l.resolver?.kind === 'npc' && resolverHere(l, scene));
  if (owed.length !== 1) return null;
  logTagDebug(`quest_handin backup — the player asked ${owed[0]!.resolver!.id} for the pay for "${owed[0]!.name}"`);
  return { type: 'quest_handin', id: owed[0]!.id };
}

/** Coin the narrator handed a hero (CURRENCY_ADD) from someone a job is tied to. From the one a finished job is owed by,
 * it is that job's hand-in (autoplay 2026-11-24: paid as CURRENCY_ADD, the job stayed open to be paid again) — the
 * hand-in is pushed onto `questEffects` and the narrator's coin dropped from `otherEffects`, the hand-in paying it. From
 * the giver of the one open job being talked over, unfinished, it is an advance on its pay: kept, and taken off what the
 * hand-in pays (autoplay 2026-11-25: "two up front" paid in full, then the whole reward again at the end). */
export async function coinFromGiver(cid: string, otherEffects: TagEffect[], questEffects: TagEffect[], tracks: GroupColor[] | null): Promise<void> {
  if (!otherEffects.some(e => e.type === 'currency_add') || questEffects.some(e => e.type === 'quest_handin')) return;
  const manifest = await readManifest(cid);
  const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
  const owed = (await readQuestlines(cid, ['complete'])).filter(l => !l.reward?.paid && l.resolver?.kind === 'npc' && resolverHere(l, scene));
  const coin = otherEffects.filter((e): e is Extract<TagEffect, { type: 'currency_add' }> => e.type === 'currency_add');
  // More than one job owed by them: the one whose agreed pay is the coin given — otherwise it isn't clear which.
  const line = owed.length === 1 ? owed[0] : owed.find(l => coin.some(c => c.denom === l.reward?.coin?.denom && c.amount === l.reward?.coin?.amount));
  if (line) {
    logTagDebug(`quest_handin backup — coin from ${line.resolver!.id} for "${line.name}" is its hand-in`);
    questEffects.push({ type: 'quest_handin', id: line.id });
    for (let i = otherEffects.length - 1; i >= 0; i--) if (otherEffects[i]!.type === 'currency_add') otherEffects.splice(i, 1);
    return;
  }
  const giver = scene?.conversation?.npc;
  // Their open jobs with coin pay still owed: one, or which one it's on isn't clear. None open, the one they're offering
  // and haven't handed over yet (planned, its pay set) — coin paid at the offer is that job's advance too
  // (narrator-probe: "what's the job?" got five gold, and the hand-in would have paid the whole fee again).
  const unpaidOf = async (status: 'open' | 'undiscovered') => {
    const theirs = giver ? (await readQuests(cid, [status])).filter(q => q.relatedNpc === toSlug(giver) && q.questlineId) : [];
    return (await Promise.all(theirs.map(q => readQuestline(cid, q.questlineId!)))).filter((l): l is Questline => !!l?.reward?.coin && !l.reward.paid && l.status !== 'complete');
  };
  const open = await unpaidOf('open');
  const unpaid = open.length ? open : await unpaidOf('undiscovered');
  const job = unpaid.length === 1 ? unpaid[0]! : null;
  if (!job) return;
  // Net of coin taken back in the same reply ("[[CURRENCY_REMOVE:15]] [[CURRENCY_ADD:15]]" handed nothing over).
  const cp = (e: { denom: keyof typeof COIN_VALUE_CP; amount: number }) => e.amount * COIN_VALUE_CP[e.denom];
  const given = coin.reduce((n, e) => n + cp(e), 0) - otherEffects.reduce((n, e) => n + (e.type === 'currency_remove' && coin.some(c => c.player === e.player) ? cp(e) : 0), 0);
  if (given <= 0) return;
  logTagDebug(`advance — ${giver} paid ${given} cp up front on "${job.name}"`);
  await upsertQuestlines(cid, [{ ...job, reward: { ...job.reward!, advanceCp: (job.reward!.advanceCp ?? 0) + given } }]);
}
