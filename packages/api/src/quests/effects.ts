// The quest tags applied to the quest files and their questlines (docs/QUESTLINES.md), moved out of effects.ts.
// QUEST_ADD opens a quest, and it's planned (quests/plan.ts). QUEST_RESOLVE: its goals are met — its XP is paid and the
// checker decides what its questline does next (quests/checker.ts); QUEST_FAIL the same, failed. QUEST_REWARD haggles
// the questline's pay; QUEST_HANDIN pays it, once the questline is complete and its resolver is here.
import type { GroupColor, Quest, Questline } from 'shared';
import { isDungeonQuest, isOpenLine } from 'shared';
import { dungeonsIn } from '@/state.ts';
import { readManifest, readQuestline, readQuests, readQuestsById, newQuest, upsertQuestlines, upsertQuests, updateWorldMap, readWorldMap, VISIBLE_QUEST_STATUSES } from '@/storage.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { logTagDebug } from '@/logger.ts';
import { parseReward } from '@/missives.ts';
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
      const speaker = scene?.conversation?.npc;
      if (existing?.status === 'undiscovered' && existing.relatedNpc && speaker && speaker !== existing.relatedNpc) {
        logTagDebug(`quest_add "${effect.id}" is ${existing.relatedNpc}'s — ${speaker} gets a quest of their own`);
        add = { type: 'quest_add', id: await freshId(cid, effect.name), name: effect.name, description: effect.description, relatedNpc: speaker, ...(effect.reward ? { reward: effect.reward } : {}) };
        existing = undefined;
      }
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
