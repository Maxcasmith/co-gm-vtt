// The quest tags (QUEST_ADD, QUEST_UPDATE, QUEST_REWARD, QUEST_RESOLVE) applied to the quest files, moved out of
// effects.ts. A quest's plan (quests/plan.ts) hooks in here: taken, it's planned; resolved, it pays out in full.
import type { CurrencyDenomination, GroupColor } from 'shared';
import { trackOf } from 'shared';
import { listCharacters, readManifest, readQuests, readQuestsById, upsertQuests, updateWorldMap, VISIBLE_QUEST_STATUSES } from '@/storage.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { logTagDebug } from '@/logger.ts';
import { io, campaignRoom } from '@/state.ts';
import { advancePlotArc } from '@/plotArcs.ts';
import { parseReward, rewardShares } from '@/missives.ts';
import { broadcastWorldMap } from '@/socketHandlers/worldMap.ts';
import { groupTrack, getPartyGroups, sceneFor } from '@/partyGroups.ts';
import { planQuest, readPlan } from './plan.ts';
import { capReward, settleQuest } from './progress.ts';

export type QuestEffect = Extract<TagEffect, { type: 'quest_add' | 'quest_update' | 'quest_resolve' | 'quest_reward' }>;
export const isQuestEffect = (e: TagEffect): e is QuestEffect =>
  e.type === 'quest_add' || e.type === 'quest_update' || e.type === 'quest_resolve' || e.type === 'quest_reward';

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
  const settled: typeof quests = [];

  for (const effect of effects) {
    if (effect.type === 'quest_add') {
      const existing = quests.find(q => q.id === effect.id);
      const relatedNpc = existing?.relatedNpc ?? effect.relatedNpc;
      const hookSite = existing || effect.relatedLocation ? undefined : await takeEventHook(cid, tracks);
      const relatedLocation = existing?.relatedLocation ?? effect.relatedLocation ?? hookSite ?? scene?.currentLocation ?? undefined;
      if (existing) {
        if (existing.status !== 'open') opened.push(existing.id);
        existing.status = 'open';
        if (effect.reward) existing.reward = effect.reward;
        if (relatedNpc) existing.relatedNpc = relatedNpc;
        if (relatedLocation) existing.relatedLocation = relatedLocation;
      } else {
        quests.push({
          id: effect.id, name: effect.name, description: effect.description, status: 'open', log: [], addedAt: today,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}), ...(effect.reward ? { reward: effect.reward } : {}),
        });
        newQuests.push({ id: effect.id, name: effect.name });
        opened.push(effect.id);
      }
    } else if (effect.type === 'quest_update') {
      const q = quests.find(q => q.id === effect.id);
      if (q) q.log.push({ date: today, text: effect.entry });
    } else if (effect.type === 'quest_reward') {
      const q = quests.find(q => q.id === effect.id);
      if (q && !q.reward?.paid) {
        q.reward = parseReward(effect.reward);
        // A planned quest's giver can only pay what they have (quests/progress.ts capReward).
        const plan = q.reward.coin ? await readPlan(cid, q.id) : null;
        if (plan && q.reward.coin) {
          const { coin, capped } = capReward(plan, q.reward.coin);
          if (capped) { q.reward = { text: `${coin.amount} ${coin.denom}`, coin }; logTagDebug(`CAPPED quest_reward "${effect.id}" at ${coin.amount} ${coin.denom} — all the giver has`); }
        }
      } else logTagDebug(`DROPPED quest_reward — no unpaid quest "${effect.id}"`);
    } else if (effect.type === 'quest_resolve') {
      const q = quests.find(q => q.id === effect.id);
      // A dungeon thread's beat completes on its own condition (dungeon/facts.ts), and its thread is the
      // Director's to end — a narrator marking it done would leave the thread with no beat and nobody to write one.
      if (q?.threadId) { logTagDebug(`DROPPED quest_resolve — "${effect.id}" is a dungeon beat`); continue; }
      if (q && q.status !== 'resolved') { q.status = 'resolved'; settled.push(q); }
      if (q?.reward?.coin && !q.reward.paid) {
        payouts.push(...await rewardPayouts(cid, tracks, q.reward.coin));
        q.reward.paid = true;
      }
      // If this quest was the live beat of a plot arc, this pushes the next beat into `quests`
      // (or drops the finished arc) — must run before the write below picks it up.
      await advancePlotArc(cid, effect.id, quests);
    }
  }

  await upsertQuests(cid, quests);
  // Taken: planned in the background (quests/plan.ts). Signed off: XP, memory and the loose end, after the coin.
  for (const id of opened) void planQuest(cid, id, tracks);
  for (const q of settled) void settleQuest(cid, q, tracks);
  io.to(campaignRoom(cid)).emit('quest:update', { quests: quests.filter(q => q.status !== 'undiscovered'), act: manifest?.act ?? 1, ...(newQuests.length ? { newQuests } : {}) });
  return payouts;
}

/** A resolved quest's coin, split evenly over the living members of the group that resolved it. */
async function rewardPayouts(cid: string, tracks: GroupColor[] | null, coin: { denom: CurrencyDenomination; amount: number }): Promise<TagEffect[]> {
  const [chars, groups] = await Promise.all([listCharacters(cid), getPartyGroups(cid)]);
  const paid = chars.filter(c => !c.deathState && (!tracks || tracks.includes(trackOf(groups, c.name))));
  const shares = rewardShares(coin.amount, paid.length);
  return paid.flatMap((c, i) => shares[i] ? [{ type: 'currency_add' as const, player: c.name, denom: coin.denom, amount: shares[i]! }] : []);
}

