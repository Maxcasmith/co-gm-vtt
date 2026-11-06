// A planned quest in play (quests/planTypes.ts): what the narrator is shown of it, how it moves on — the site found
// (investigation → climax), the dungeon over (climax → resolution, the quest becoming its next step) — and what its
// sign-off pays beyond the coin: XP against the quest's level, the town's memory, and the loose end it leaves.
import type { Dungeon, GroupColor, Quest } from 'shared';
import { COIN_VALUE_CP, XP_THRESHOLDS, haggleDc, trackOf } from 'shared';
import { appendEntityNotes, getConfig, listCharacters, readQuests, readQuestsById, readWorldMap, resolveLocationSlug, updateCharacter, updateWorldMap, upsertQuests, VISIBLE_QUEST_STATUSES, writeEntityPart, readEntity, readManifest } from '@/storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { placeAsObject } from '@/clearProse.ts';
import { hintedHex } from '@/worldMap.ts';
import { getPartyGroups, postChat, readChatContext } from '@/partyGroups.ts';
import { applyNpcRel } from '@/session-processor/npcMemory.ts';
import { io, campaignRoom, playerSocketIds } from '@/state.ts';
import { logError } from '@/logger.ts';
import { toSlug } from '@/combat/dice.ts';
import { readPlan, writePlan } from './plan.ts';
import { outcomePrompt } from './planPrompts.ts';
import { MAX_CHAIN, XP_SHARE, coinCp, type Coin, type QuestPlan } from './planTypes.ts';

const ABANDONED = 'Party abandoned mission';

/** XP each hero earns for it: a share of the gap between the quest's level and the next, by size. */
export function questXp(plan: Pick<QuestPlan, 'size' | 'level'>): number {
  const level = Math.min(Math.max(1, plan.level), 20);
  const gap = (XP_THRESHOLDS[level] ?? XP_THRESHOLDS[19]! + 50000) - XP_THRESHOLDS[level - 1]!;
  return Math.round(gap * XP_SHARE[plan.size]);
}

/** A haggled reward never past what the giver could pay. Converted into the asked coin when it fits whole, else theirs. */
export function capReward(plan: Pick<QuestPlan, 'canPay'>, asked: Coin): { coin: Coin; capped: boolean } {
  if (coinCp(asked) <= coinCp(plan.canPay)) return { coin: asked, capped: false };
  const whole = Math.floor(coinCp(plan.canPay) / COIN_VALUE_CP[asked.denom]);
  return { coin: whole > 0 && whole * COIN_VALUE_CP[asked.denom] === coinCp(plan.canPay) ? { denom: asked.denom, amount: whole } : plan.canPay, capped: true };
}

/** The Persuasion DC to talk the giver from their offer up to the most they could pay (the shops' haggle formula). */
export const haggleUpDc = (plan: Pick<QuestPlan, 'offer' | 'canPay'>) =>
  haggleDc(coinCp(plan.canPay) - coinCp(plan.offer), coinCp(plan.canPay), { greed: 0.5, bargaining: 0.5, relationship: 50 }, 0).dc ?? 20;

const coinText = (c: Coin) => `${c.amount} ${c.denom}`;

/** What the narrator sees of a quest's plan: the stage it's in, never what comes after (Max, 2026-11-06, F). */
export function planBlock(plan: QuestPlan, quest: Quest): string {
  const lines = ['  Plan (DM eyes only — the party finds this out through play, never from you outright):'];
  if (!quest.reward?.paid) {
    const dc = haggleUpDc(plan);
    lines.push(coinCp(plan.canPay) > coinCp(plan.offer)
      ? `  Reward: they offer ${coinText(plan.offer)}. Asked for more, they go up to ${coinText(plan.canPay)} at most, and only on a Persuasion check, DC ${dc}. Never more than ${coinText(plan.canPay)}.`
      : `  Reward: ${coinText(plan.offer)} — all they have. They can't go higher.`);
  }
  if (plan.stage === 'investigation') {
    lines.push(`  Now: finding out what is going on. What shows something is wrong: ${plan.hook}`);
    if (plan.leads.length) {
      lines.push('  Leads — any one moves them on. When someone tells the party where a place is, put it on their map: [[RUMOR:<place name exactly>:<direction and distance>]].');
      for (const l of plan.leads) lines.push(`  - ${l.kind}: ${l.who}, at ${l.where} — what it tells: ${l.tells}`);
    }
    if (plan.setback?.twist) lines.push(`  The twist — play it only once they are close, never before: ${plan.setback.twist} A clue they can find first: ${plan.setback.clue}`);
    if (plan.setback && !plan.choice) lines.push(`  The hard choice, when it comes: ${plan.setback.choice.question} ${plan.setback.choice.options.map(o => `${o.choice} (costs: ${o.cost})`).join(' / ')}`);
    if (plan.size === 'medium') lines.push(`  When it is settled: [[QUEST_RESOLVE:${quest.id}]] — the giver pays then.`);
  } else if (plan.stage === 'climax' && plan.site) {
    lines.push(plan.abandoned
      ? `  Now: they left ${plan.site.name} before it was done. It is still there, and worse. When it is settled: [[QUEST_RESOLVE:${quest.id}]].`
      : `  Now: they know where it comes to a head — ${plan.site.name}. Going inside is [[DUNGEON_GEN:${plan.site.name}:<genre>]].`);
    if (plan.setback && !plan.choice) lines.push(`  The hard choice, if it hasn't come yet: ${plan.setback.choice.question} ${plan.setback.choice.options.map(o => `${o.choice} (costs: ${o.cost})`).join(' / ')}`);
  } else {
    lines.push(plan.size === 'small'
      ? `  Now: ${plan.wants} When it's done: [[QUEST_RESOLVE:${quest.id}]] — the giver pays then.`
      : `  Now: ${quest.name} — ${quest.description} When it's done: [[QUEST_RESOLVE:${quest.id}]] — the giver pays then.`);
  }
  return lines.join('\n');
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
  io.to(campaignRoom(cid)).emit('quest:update', { quests: await readQuests(cid, VISIBLE_QUEST_STATUSES), act: (await readManifest(cid))?.act ?? 1 });
}

/** The open quest a dungeon at `site` is for: the one planned to come to a head there, else one tied to that place.
 * Null — the dungeon writes its own quest, as it always has. */
export async function linkedQuestFor(cid: string, site: string): Promise<Quest | null> {
  const open = (await readQuests(cid, ['open'])).filter(q => !q.threadId && !q.sourceDungeonId);
  for (const q of open) {
    const plan = await readPlan(cid, q.id);
    if (plan?.site?.slug === site && plan.stage !== 'resolution') return q;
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

interface Outcome { name: string; description: string; log: string; choice?: string; villainEscaped?: boolean; goTo?: { name: string; hint: string; brief: string } }

export function checkOutcome(raw: unknown, choices: string[]): Outcome | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  const out: Outcome = { name: s(r.name), description: s(r.description), log: s(r.log) };
  const gaps: string[] = [];
  if (!out.name || !out.description || !out.log) gaps.push('"name", "description" and "log" are all needed.');
  const choice = s(r.choice);
  if (choice) {
    const hit = choices.find(c => c.toLowerCase() === choice.toLowerCase()) ?? choices.find(c => choice.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(choice.toLowerCase()));
    if (hit) out.choice = hit; else if (choices.length) gaps.push(`"choice" must be one of the options word for word: ${choices.map(c => `"${c}"`).join(', ')} — or null.`);
  }
  if (typeof r.villainEscaped === 'boolean') out.villainEscaped = r.villainEscaped;
  const g = (r.goTo ?? null) as Record<string, unknown> | null;
  if (g && s(g.name)) out.goTo = { name: s(g.name), hint: s(g.hint), brief: s(g.brief) };
  const bad = [out.name, out.description, out.log].flatMap(placeAsObject);
  if (bad.length) gaps.push(`Say plainly who does what, and where — never "${bad.join('", "')}".`);
  return gaps.length ? gaps.join(' ') : out;
}

async function readOutcome(cid: string, quest: Quest, plan: QuestPlan, threads: Array<{ name: string; outcome: string }>, abandoned: boolean, adapter?: StoryProviderAdapter): Promise<Outcome | null> {
  const chat = (await readChatContext(cid, 'all')).slice(-40).map(m => `[${m.senderName}]: ${m.text}`).join('\n').slice(-6000);
  const a = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
  return focused('quest outcome', a, () => {}, outcomePrompt({ quest, plan, threads, abandoned, chat, canChain: plan.chain < MAX_CHAIN }),
    raw => checkOutcome(raw, plan.setback?.choice.options.map(o => o.choice) ?? []));
}

/** The dungeon a quest was carried into is over. The quest doesn't end — it becomes its next step, read from how
 * it actually went (Max: "your princess is in another castle"), or, walked out of, what's worse now. Mutates and
 * returns `quest`; the caller writes it. */
export async function onDungeonEnded(cid: string, quest: Quest, dungeon: Dungeon, adapter?: StoryProviderAdapter): Promise<Quest> {
  const today = new Date().toISOString().slice(0, 10);
  const threads = (dungeon.threads ?? []).map(t => ({ name: t.name, outcome: t.outcome ?? '' }));
  const mine = dungeon.threads?.find(t => t.campaignQuestId === quest.id);
  const abandoned = mine?.outcome === ABANDONED;
  delete quest.threadId;
  delete quest.condition;
  const plan = await readPlan(cid, quest.id);
  if (!plan) { quest.log.push({ date: today, text: mine?.outcome || `Came out of ${dungeon.name}.` }); return quest; }
  plan.chain += 1;
  const got = await readOutcome(cid, quest, plan, threads, abandoned, adapter).catch(err => { logError('quests/progress:outcome', err); return null; });
  quest.log.push({ date: today, text: got?.log || mine?.outcome || `Came out of ${dungeon.name}.` });
  if (got?.choice) plan.choice = got.choice;
  if (got?.villainEscaped !== undefined) plan.villainEscaped = got.villainEscaped;
  if (abandoned) {
    plan.abandoned = true;
    plan.stage = 'climax';
    if (got) quest.description = got.description;
  } else {
    const next = got ?? { name: plan.resolution.next.name, description: plan.resolution.next.description };
    quest.name = next.name;
    quest.description = next.description;
    plan.stage = 'resolution';
    // It carries on somewhere else: that place goes on the map, known (the dungeon just told them), as the next climax.
    if (got?.goTo && plan.chain < MAX_CHAIN) {
      const slug = await resolveLocationSlug(cid, got.goTo.name);
      const from = plan.site?.slug;
      await updateWorldMap(cid, map => {
        if (!map.locations[slug]) map.locations[slug] = { name: got.goTo!.name, hex: hintedHex(map, (from && map.locations[from]?.hex) || { q: 0, r: 0 }, got.goTo!.hint || undefined, slug), kind: 'site', known: false, revealed: true, addedInPlay: true, aliases: [] };
        else map.locations[slug]!.revealed = true;
      });
      if (!(await readEntity(cid, 'location', slug))) await writeEntityPart(cid, 'location', slug, 'profile', `# ${got.goTo.name}\n\n## DM Notes\n**Kind:** site\n${got.goTo.brief}\n`);
      plan.site = { slug, name: got.goTo.name, brief: got.goTo.brief };
      plan.stage = 'climax';
    }
  }
  await writePlan(cid, plan);
  return quest;
}

/** The sign-off, after the coin is paid (quests/effects.ts): XP for each hero who saw it through, the giver's and
 * the town's memory of it, and the loose end it leaves as a hook for later. Once per quest. */
export async function settleQuest(cid: string, quest: Quest, tracks: GroupColor[] | null, adapter?: StoryProviderAdapter): Promise<void> {
  try {
    const plan = await readPlan(cid, quest.id);
    if (plan?.settled) return;
    const [chars, groups] = await Promise.all([listCharacters(cid), getPartyGroups(cid)]);
    const heroes = chars.filter(c => !c.deathState && (!tracks || tracks.includes(trackOf(groups, c.name))));
    const level = plan?.level ?? (heroes.length ? Math.round(heroes.reduce((n, c) => n + (c.level ?? 1), 0) / heroes.length) : 1);
    const xp = questXp({ size: plan?.size ?? 'small', level });
    if (plan) { plan.settled = true; await writePlan(cid, plan); }
    await Promise.all(heroes.map(c => updateCharacter(cid, c.id, ch => ({ ...ch, xp: (ch.xp ?? 0) + xp }))));
    for (const c of heroes) { const sid = playerSocketIds.get(c.id); if (sid) io.to(sid).emit('character:reward:update', { characterId: c.id }); }
    if (heroes.length) await postChat(cid, { text: `Quest complete: ${quest.name}. ${heroes.length > 1 ? 'Each of you gains' : 'You gain'} ${xp} XP.`, senderName: 'System', timestamp: Date.now() }, heroes.map(c => c.name));
    if (!plan) return;
    const giver = plan.giver;
    if (giver) {
      for (const c of heroes) await applyNpcRel(cid, giver, c.name, 10, `saw "${quest.name}" through`);
      await appendEntityNotes(cid, 'npc', giver, `${heroes.map(c => c.name).join(', ')} saw "${quest.name}" through.`, '## Observed');
    }
    if (plan.town) await appendEntityNotes(cid, 'location', plan.town, `Remembered: ${plan.resolution.remembered}`, '## Scene Notes');
    // The loose end: one that needs the villain free only follows if they got away — asked of the play when unknown.
    const le = plan.resolution.looseEnd;
    let free = plan.villainEscaped;
    if (le.needsVillainFree && plan.villain && free === undefined) free = (await readOutcome(cid, quest, plan, [], false, adapter))?.villainEscaped;
    if (le.needsVillainFree && free !== true) return;
    const id = `${quest.id}-after`;
    if ((await readQuestsById(cid, [id])).length) return;
    await upsertQuests(cid, [{
      id, name: le.name, description: le.description, status: 'undiscovered', log: [], addedAt: new Date().toISOString().slice(0, 10),
      ...(plan.town ? { relatedLocation: plan.town } : {}), ...(plan.villain && free ? { relatedNpc: toSlug(plan.villain.name) } : {}),
    }]);
  } catch (err) { logError('quests/progress:settle', err); }
}
