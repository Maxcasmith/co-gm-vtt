// A planned quest in play (quests/planTypes.ts) and the questline it belongs to (docs/QUESTLINES.md): what the narrator
// is shown of it, how it moves on (the site found: investigation → climax), how it ends — resolved, failed, or the
// dungeon it was carried into over, each sending it to the checker (quests/checker.ts) — and what is paid: XP for each
// quest done, then the coin, the giver's memory, the town's and the loose end at the hand-in.
import type { Dungeon, GroupColor, Quest, Questline, QuestGoal, QuestReward, SessionManifest } from 'shared';
import { COIN_VALUE_CP, XP_THRESHOLDS, haggleDc, isDungeonQuest, isOpenLine, trackOf } from 'shared';
import { appendEntityNotes, listCharacters, readQuest, readQuests, readQuestsById, readWorldMap, updateCharacter, upsertQuestlines, upsertQuests } from '@/storage.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { getPartyGroups, postChat } from '@/partyGroups.ts';
import { rewardShares } from '@/missives.ts';
import { applyNpcRel } from '@/session-processor/npcMemory.ts';
import { dungeonsIn, io, playerSocketIds } from '@/state.ts';
import { logError } from '@/logger.ts';
import { toSlug } from '@/combat/dice.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { readPlan, writePlan } from './plan.ts';
import { runChecker } from './checker.ts';
import { onQuestSettled } from '@/storyEvents/engine.ts';
import { XP_SHARE, coinCp, type Coin, type QuestPlan, type QuestSize } from './planTypes.ts';

import { ABANDONED } from '@/dungeon/toolkit.ts';

/** XP each hero earns for a quest done: a share of the gap between its level and the next, by size. */
export function questXp(plan: { size: QuestSize; level: number }): number {
  const level = Math.min(Math.max(1, plan.level), 20);
  const gap = (XP_THRESHOLDS[level] ?? XP_THRESHOLDS[19]! + 50000) - XP_THRESHOLDS[level - 1]!;
  return Math.round(gap * XP_SHARE[plan.size]);
}

/** A haggled reward never past what the giver could pay. Converted into the asked coin when it fits whole, else theirs. */
export function capReward(cap: { canPay: Coin }, asked: Coin): { coin: Coin; capped: boolean } {
  if (coinCp(asked) <= coinCp(cap.canPay)) return { coin: asked, capped: false };
  const whole = Math.floor(coinCp(cap.canPay) / COIN_VALUE_CP[asked.denom]);
  return { coin: whole > 0 && whole * COIN_VALUE_CP[asked.denom] === coinCp(cap.canPay) ? { denom: asked.denom, amount: whole } : cap.canPay, capped: true };
}

/** The Persuasion DC to talk the giver from their offer up to the most they could pay (the shops' haggle formula). */
export const haggleUpDc = (offer: Coin, canPay: Coin) =>
  haggleDc(coinCp(canPay) - coinCp(offer), coinCp(canPay), { greed: 0.5, bargaining: 0.5, relationship: 50 }, 0).dc ?? 20;

const coinText = (c: Coin) => `${c.amount} ${c.denom}`;
const goalList = (goals: QuestGoal[]) => goals.map(g => `${g.status === 'met' ? '✓' : g.status === 'blocked' ? '✗' : '○'} ${g.text}`).join(' · ');

/** What the narrator sees of a planned quest: its questline's goals, its own, the stage it's in — never what comes
 * after (Max, 2026-11-06, F) — and how it ends: done, or failed. */
export function planBlock(plan: QuestPlan, quest: Quest, line: Questline | null): string {
  const lines = ['  Plan (DM eyes only — the party finds this out through play, never from you outright):'];
  if (line?.goals.length && line.questIds.length > 1) lines.push(`  Part of "${line.name}", done when: ${goalList(line.goals)}`);
  if (quest.goals.length) lines.push(`  This quest is done when: ${goalList(quest.goals)}`);
  const offer = line?.reward?.coin, canPay = line?.canPay;
  if (offer && canPay && !line.reward?.paid) {
    lines.push(coinCp(canPay) > coinCp(offer)
      ? `  Reward, paid when the whole job is handed in: they offer ${coinText(offer)}. Asked for more, they go up to ${coinText(canPay)} at most, and only on a Persuasion check, DC ${haggleUpDc(offer, canPay)}. Never more than ${coinText(canPay)}.`
      : `  Reward, paid when the whole job is handed in: ${coinText(offer)} — all they have. They can't go higher.`);
  }
  if (plan.stage === 'investigation') {
    lines.push(`  Now: finding out what is going on. What shows something is wrong: ${plan.hook}`);
    if (plan.leads.length) {
      lines.push('  Leads — any one moves them on. When someone tells the party where a place is, put it on their map: [[RUMOR:<place name exactly>:<direction and distance>]].');
      for (const l of plan.leads) lines.push(`  - ${l.kind}: ${l.who}, at ${l.where} — what it tells: ${l.tells}`);
    }
    if (plan.setback?.twist) lines.push(`  The twist — play it only once they are close, never before: ${plan.setback.twist} A clue they can find first: ${plan.setback.clue}`);
    if (plan.setback && !plan.choice) lines.push(`  The hard choice, when it comes: ${plan.setback.choice.question} ${plan.setback.choice.options.map(o => `${o.choice} (costs: ${o.cost})`).join(' / ')}`);
  } else if (plan.stage === 'climax' && plan.site) {
    lines.push(`  Now: they know where it comes to a head — ${plan.site.name}. Going inside is [[DUNGEON_GEN:${plan.site.name}:<genre>]].`);
    if (plan.setback && !plan.choice) lines.push(`  The hard choice, if it hasn't come yet: ${plan.setback.choice.question} ${plan.setback.choice.options.map(o => `${o.choice} (costs: ${o.cost})`).join(' / ')}`);
  } else lines.push(`  Now: ${plan.wants}`);
  lines.push(`  When this quest's goals are met: [[QUEST_RESOLVE:${quest.id}]]. If it can no longer be done the way it is going — the one they needed is dead or gone, the trail is lost, they gave up: [[QUEST_FAIL:${quest.id}|what happened, one sentence]].`);
  return lines.join('\n');
}

/** A complete questline waiting to be handed in — what the narrator is shown, and whether its resolver is here. */
export function handInBlock(line: Questline, resolverHere: boolean): string {
  const who = line.resolver?.id.replace(/-/g, ' ') ?? 'whoever asked';
  const pay = line.reward && !line.reward.paid ? ` They pay ${line.reward.text} then.` : '';
  return `- ${line.id}: "${line.name}" — the job is done; it is handed in to ${who}.${pay}${resolverHere ? ` ${who} is here: when the party tells them it's done, [[QUEST_HANDIN:${line.id}]].` : ' Not here — they have to go back.'}`;
}

/** Open quests and their plans, together. */
async function openPlans(cid: string): Promise<Array<{ quest: Quest; plan: QuestPlan }>> {
  const quests = await readQuests(cid, ['open']);
  const plans = await Promise.all(quests.map(q => readPlan(cid, q.id)));
  return quests.flatMap((quest, i) => plans[i] ? [{ quest, plan: plans[i]! }] : []);
}

/** Any planned quest whose site the party now knows of — told by a RUMOR, walked past, travelled to — moves on to
 * its climax. Run before each open-world narration, so every way a place gets lit counts. */
export async function onSitesRevealed(cid: string): Promise<void> {
  const map = await readWorldMap(cid);
  if (!map) return;
  const moved: Quest[] = [];
  for (const { quest, plan } of await openPlans(cid)) {
    if (plan.stage !== 'investigation' || !plan.site || !map.locations[plan.site.slug]?.revealed) continue;
    plan.stage = 'climax';
    await writePlan(cid, plan);
    quest.log.push({ date: new Date().toISOString().slice(0, 10), text: `Found out where: ${plan.site.name}.` });
    moved.push(quest);
  }
  if (!moved.length) return;
  await upsertQuests(cid, moved);
  await emitQuests(cid);
}

/** The open quest a dungeon at `site` is for: the one planned to come to a head there, else one tied to that place.
 * Null — the dungeon writes its own quest, as it always has. */
export async function linkedQuestFor(cid: string, site: string, here?: string | null): Promise<Quest | null> {
  const open = (await readQuests(cid, ['open'])).filter(q => !isDungeonQuest(q) && !q.sourceDungeonId);
  // The dungeon's own place, or the place the party opened it from: "the Weigh House cellar" has its own slug, but it is
  // the quest's site when they walked down into it from there (veyr-c3 2026-11-24).
  const at = new Set([site, ...(here ? [here] : [])]);
  for (const q of open) {
    const plan = await readPlan(cid, q.id);
    if (plan?.site?.slug && at.has(plan.site.slug) && plan.stage !== 'resolution') return q;
  }
  return open.find(q => q.relatedLocation === site) ?? null;
}

/** What the dungeon is told of the quest that brings the party in — the truth it's built around. */
export async function questContextFor(cid: string, quest: Quest): Promise<string> {
  const plan = await readPlan(cid, quest.id);
  return [`The quest that brings the party here: ${quest.name} — ${quest.description}`,
    plan && `What is really going on (DM eyes only): ${plan.truth}`,
    plan?.villain && `Behind it: ${plan.villain.name} — ${plan.villain.what}`,
    plan?.setback && !plan.choice && `A hard choice that may come here: ${plan.setback.choice.question}`].filter(Boolean).join('\n');
}

/** The dungeon a quest was carried into is over: the strand it opened lost (walked out of, or a goal that can never be)
 * fails the quest; otherwise it is done. Either way the checker reads how it went and decides what the questline does
 * next. */
export async function onDungeonEnded(cid: string, quest: Quest, dungeon: Dungeon, adapter?: StoryProviderAdapter): Promise<Quest> {
  const today = new Date().toISOString().slice(0, 10);
  const strands = (dungeon.questlines ?? []).map(t => ({ name: t.name, outcome: t.outcome ?? '' }));
  const mine = dungeon.questlines?.find(t => t.parentQuestId === quest.id);
  const failed = mine?.status === 'lost';
  const how = mine?.outcome === ABANDONED ? `They left ${dungeon.name} before it was done.` : mine?.outcome || `Came out of ${dungeon.name}.`;
  quest.log.push({ date: today, text: how });
  quest.status = failed ? 'failed' : 'resolved';
  await upsertQuests(cid, [quest]);
  if (!failed) await payQuestXp(cid, quest, null);
  void runChecker(cid, quest.id, { failed, how, strands }, adapter);
  void onQuestSettled(cid, quest.id);
  return quest;
}

/** XP for a quest done, to each hero who saw it through — once per quest. A quest nobody planned is small, at the
 * party's level. */
export async function payQuestXp(cid: string, quest: Quest, tracks: GroupColor[] | null): Promise<void> {
  try {
    const plan = await readPlan(cid, quest.id);
    if (plan?.settled) return;
    const heroes = await heroesOf(cid, tracks);
    const level = plan?.level ?? (heroes.length ? Math.round(heroes.reduce((n, c) => n + (c.level ?? 1), 0) / heroes.length) : 1);
    const xp = questXp({ size: plan?.size ?? 'small', level });
    if (plan) await writePlan(cid, { ...plan, settled: true });
    await Promise.all(heroes.map(c => updateCharacter(cid, c.id, ch => ({ ...ch, xp: (ch.xp ?? 0) + xp }))));
    for (const c of heroes) { const sid = playerSocketIds.get(c.id); if (sid) io.to(sid).emit('character:reward:update', { characterId: c.id }); }
    if (heroes.length) await postChat(cid, { text: `Quest complete: ${quest.name}. ${heroes.length > 1 ? 'Each of you gains' : 'You gain'} ${xp} XP.`, senderName: 'System', timestamp: Date.now() }, heroes.map(c => c.name));
  } catch (err) { logError('quests/progress:xp', err); }
}

async function heroesOf(cid: string, tracks: GroupColor[] | null) {
  const [chars, groups] = await Promise.all([listCharacters(cid), getPartyGroups(cid)]);
  return chars.filter(c => !c.deathState && (!tracks || tracks.includes(trackOf(groups, c.name))));
}

/** A reward's coin, split evenly over the living members of the group being paid. */
export async function rewardPayouts(cid: string, tracks: GroupColor[] | null, coin: NonNullable<QuestReward['coin']>): Promise<TagEffect[]> {
  const paid = await heroesOf(cid, tracks);
  const shares = rewardShares(coin.amount, paid.length);
  return paid.flatMap((c, i) => shares[i] ? [{ type: 'currency_add' as const, player: c.name, denom: coin.denom, amount: shares[i]! }] : []);
}

/** Is the questline's resolver where the party is — in the scene, or the one they're talking to? */
export function resolverHere(line: Questline, scene: Pick<SessionManifest, 'npcs' | 'currentLocation' | 'conversation'> | null): boolean {
  if (!line.resolver) return true;
  if (!scene) return false;
  // The talk holds the name as said ("Mara Doss"); the resolver is a slug.
  return line.resolver.kind === 'npc' ? scene.npcs.includes(line.resolver.id) || (!!scene.conversation && toSlug(scene.conversation.npc) === line.resolver.id) : scene.currentLocation === line.resolver.id;
}

/** The hand-in: a complete questline, its resolver here, pays — the coin to the group, the giver's warmth and memory,
 * the town's memory of it, and the loose end its last quest left (only if the one behind it went free, when it needs
 * that). Resolved; never twice. Returns the coin to pay, as effects. */
export async function handIn(cid: string, line: Questline, tracks: GroupColor[] | null): Promise<TagEffect[]> {
  // What the giver paid up front comes off it (quests/effects.ts coinFromGiver), rounded in the party's favour.
  const coin = line.reward?.coin && { ...line.reward.coin, amount: Math.max(0, line.reward.coin.amount - Math.floor((line.reward.advanceCp ?? 0) / COIN_VALUE_CP[line.reward.coin.denom])) };
  const payouts = coin?.amount && !line.reward!.paid ? await rewardPayouts(cid, tracks, coin) : [];
  const heroes = await heroesOf(cid, tracks);
  await upsertQuestlines(cid, [{ ...line, status: 'resolved', ...(line.reward ? { reward: { ...line.reward, paid: true } } : {}) }]);
  try {
    if (line.resolver?.kind === 'npc') {
      for (const c of heroes) await applyNpcRel(cid, line.resolver.id, c.name, 10, `saw "${line.name}" through`);
      await appendEntityNotes(cid, 'npc', line.resolver.id, `${heroes.map(c => c.name).join(', ')} saw "${line.name}" through.`, '## Observed');
    }
    const quests = await readQuestsById(cid, line.questIds);
    const last = [...quests].reverse().find(q => q.status === 'resolved');
    const plan = last ? await readPlan(cid, last.id) : null;
    if (plan?.town) await appendEntityNotes(cid, 'location', plan.town, `Remembered: ${plan.resolution.remembered}`, '## Scene Notes');
    const le = plan?.resolution.looseEnd;
    if (plan && le && (!le.needsVillainFree || plan.villainEscaped === true)) {
      const id = `${plan.questId}-after`;
      if (!(await readQuest(cid, id))) {
        await upsertQuestlines(cid, [{ id: `ql-${id}`, name: le.name, status: 'dormant', goals: [], questIds: [id], source: 'loose-end', ...(plan.villain && plan.villainEscaped ? { resolver: { kind: 'npc' as const, id: toSlug(plan.villain.name) } } : line.resolver ? { resolver: line.resolver } : {}) }]);
        await upsertQuests(cid, [{
          id, name: le.name, description: le.description, status: 'undiscovered', log: [], addedAt: new Date().toISOString().slice(0, 10), questlineId: `ql-${id}`, goals: [],
          ...(plan.town ? { relatedLocation: plan.town } : {}), ...(plan.villain && plan.villainEscaped ? { relatedNpc: toSlug(plan.villain.name) } : {}),
        }]);
      }
    }
  } catch (err) { logError('quests/progress:handIn', err); }
  if (heroes.length) await postChat(cid, { text: `"${line.name}" is handed in.`, senderName: 'System', timestamp: Date.now() }, heroes.map(c => c.name));
  return payouts;
}

/** The quest log's backup for a resolve the narrator missed (Max, veyr-c3 2026-11-25): an open quest the players mark
 * done is done — its questline's checker reads how it went — but it pays nothing, XP or coin; whoever owes the reward
 * still settles it in play. Not a dungeon's quest, nor one whose dungeon strand is still open (those end on their own
 * facts). False when there's no such open quest. */
export async function resolveByHand(cid: string, questId: string): Promise<boolean> {
  const q = await readQuest(cid, questId);
  if (!q || q.status !== 'open' || isDungeonQuest(q) || dungeonsIn(cid).some(d => d.questlines?.some(l => l.parentQuestId === q.id && isOpenLine(l)))) return false;
  q.status = 'resolved';
  delete q.posted;
  const how = 'Marked done by hand from the quest log — no reward from that; whoever owes it still pays in play.';
  q.log.push({ date: new Date().toISOString().slice(0, 10), text: how });
  await upsertQuests(cid, [q]);
  void runChecker(cid, q.id, { failed: false, how: 'The players marked it done.' });
  void onQuestSettled(cid, q.id);
  await emitQuests(cid);
  return true;
}
