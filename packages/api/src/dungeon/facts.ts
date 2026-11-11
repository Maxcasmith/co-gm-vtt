// The engine's half of a dungeon's strands — its questlines (docs/DUNGEON-TOOLKIT.md Part 1, docs/QUESTLINES.md): every
// story-relevant thing that happens in a dungeon is recorded as a fact, and goals and quests are met against the whole
// record — so something found before anyone knew it mattered still counts (Castle Black: the coffin and the mace were found
// before the old linear quest chain reached them, and the party had to ask for them to be marked).
import type { Dungeon, DungeonFact, DungeonQuestline, DungeonRoom, FactCondition, FactPattern, Quest, RecordedFact, ThreadLead } from 'shared';
import { dungeonQuestlineId, inRoom, isOpenLine } from 'shared';
import { readQuests, saveDungeon, newQuest, upsertQuests, VISIBLE_QUEST_STATUSES } from '../storage.ts';
import { dungeonOf } from '../state.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { broadcastDungeon, roomAt } from './index.ts';
import { spawnPending } from './placer.ts';
import { buildSpawnedBosses } from './bossBuild.ts';
import { dungeonEvents, type GoalRef } from './events.ts';
import { advancePhase, phaseAfter, phaseOf } from './phase.ts';
import { logDebug } from '../logger.ts';
import { emitQuests } from '@/quests/questLog.ts';

// An item matches by name, loosely: "onyx pendant" finds "Black Onyx Pendant" and "a black onyx pendant
// resting in the soil" — names are the DM's or the item formatter's, never ids.
const bare = (s: string) => s.toLowerCase().replace(/^(?:a|an|the|some)\s+/, '').trim();
export const sameItem = (a: string, b: string) => { const x = bare(a), y = bare(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

export function factMatches(pattern: FactPattern, fact: DungeonFact): boolean {
  if (pattern.fact !== fact.kind) return false;
  const actual = fact as unknown as Record<string, unknown>;
  return Object.entries(pattern).every(([key, want]) => key === 'fact' || (key === 'item'
    ? typeof actual.item === 'string' && sameItem(String(want), actual.item)
    : actual[key] === want));
}

export function conditionMet(condition: FactCondition, facts: readonly DungeonFact[]): boolean {
  if ('all' in condition) return condition.all.every(c => conditionMet(c, facts));
  if ('any' in condition) return condition.any.some(c => conditionMet(c, facts));
  return facts.some(f => factMatches(condition, f));
}

/** A condition the facts so far rule out for good: something only the living do (walk out, join, change stance, die)
 * asked of one who is dead, or dying asked of one who has left. Only what's provable — the rest is the Director's. */
export function neverMet(c: FactCondition, facts: readonly DungeonFact[]): boolean {
  if ('any' in c) return c.any.every(x => neverMet(x, facts));
  if ('all' in c) return c.all.some(x => neverMet(x, facts));
  if (facts.some(f => factMatches(c, f))) return false;
  const dead = (id: string) => facts.some(f => f.kind === 'creature_dead' && f.entityId === id);
  const gone = (id: string) => facts.some(f => f.kind === 'npc_left' && f.entityId === id);
  switch (c.fact) {
    case 'npc_left': case 'npc_joined': case 'creature_stance': return !!c.entityId && dead(c.entityId);
    case 'creature_dead': return !!c.entityId && gone(c.entityId);
    default: return false;
  }
}

// Recorded once: walking around inside a room, or seeing the same thing twice, isn't news.
function alreadyKnown(facts: readonly DungeonFact[], fact: DungeonFact): boolean {
  if (fact.kind === 'room_entered') return facts.some(f => f.kind === 'room_entered' && f.roomId === fact.roomId && f.by === fact.by);
  if (fact.kind === 'room_searched') return facts.some(f => f.kind === 'room_searched' && f.roomId === fact.roomId);
  if (fact.kind === 'entity_discovered') return facts.some(f => f.kind === 'entity_discovered' && f.entityId === fact.entityId);
  return false;
}

/** What one new fact moved: goals met or blocked, quests completed, held creatures brought in. */
export interface FactOutcome { fact: RecordedFact; goals: GoalRef[]; beats: Quest[]; blocked: GoalRef[] }

/**
 * A strand's goals against the facts: a goal whose fact has come is met (and leaves a goal_met fact of its own, so what
 * waits on it fires); one whose fact can never come now is blocked. Then each strand is settled: a goal blocked loses
 * it, every goal met completes it (docs/QUESTLINES.md). Mutates the questlines and `facts`; returns what moved.
 */
export function settleGoals(dungeon: Dungeon, at: number, judged?: GoalRef & { evidence: string }): { met: GoalRef[]; blocked: GoalRef[]; closed: DungeonQuestline[] } {
  const facts = dungeon.facts ??= [];
  const met: GoalRef[] = [], blocked: GoalRef[] = [], closed: DungeonQuestline[] = [];
  // Met goals can meet others (a goal waiting on one): round until nothing moves.
  for (let moved = true; moved;) {
    moved = false;
    for (const line of dungeon.questlines ?? []) {
      if (!isOpenLine(line)) continue;
      for (const g of line.goals) {
        if (g.status !== 'open') continue;
        const isJudged = judged?.questlineId === line.id && judged.goalId === g.id;
        if (!isJudged && !(g.condition && conditionMet(g.condition, facts))) continue;
        Object.assign(g, { status: 'met', at, ...(isJudged ? { evidence: judged.evidence } : {}) });
        met.push({ questlineId: line.id, goalId: g.id });
        if (!isJudged) facts.push({ kind: 'goal_met', questlineId: line.id, goalId: g.id, evidence: 'its fact came', at });
        moved = true;
      }
    }
  }
  for (const line of dungeon.questlines ?? []) {
    if (!isOpenLine(line)) continue;
    for (const g of line.goals) {
      if (g.status !== 'open' || !g.condition || !neverMet(g.condition, facts)) continue;
      Object.assign(g, { status: 'blocked', at, evidence: 'what it needs can no longer happen' });
      blocked.push({ questlineId: line.id, goalId: g.id });
    }
    const lost = line.goals.some(g => g.status === 'blocked'), done = line.goals.length > 0 && line.goals.every(g => g.status === 'met');
    if (!lost && !done) continue;
    line.status = lost ? 'lost' : 'complete';
    line.outcome ??= lost ? `Lost: ${line.goals.find(g => g.status === 'blocked')!.text} can no longer be.` : line.goals.at(-1)!.text;
    closed.push(line);
  }
  return { met, blocked, closed };
}

/** Strands that just closed: each told to the story (questline_closed), and the dungeon's story over when none is open. */
export function announceClosed(cid: string, dungeon: Dungeon, closed: DungeonQuestline[]): void {
  for (const questline of closed) {
    logDebug(`[questlines] ${questline.id} ${questline.status}: ${questline.outcome}`);
    dungeonEvents.emit('questline_closed', { cid, dungeon, questline });
  }
  if (closed.length && !(dungeon.questlines ?? []).some(isOpenLine)) dungeonEvents.emit('questlines_closed', { cid, dungeon });
}

/** The open quests of strands that just closed close with them: done if the strand is complete, failed if lost. */
export async function closeQuestsOf(cid: string, dungeon: Dungeon, closed: DungeonQuestline[]): Promise<void> {
  if (!closed.length) return;
  const ids = new Set(closed.map(l => dungeonQuestlineId(dungeon.id, l.id)));
  const quests = (await readQuests(cid, VISIBLE_QUEST_STATUSES)).filter(q => ids.has(q.questlineId) && q.status === 'open');
  for (const q of quests) q.status = lineOfQuest(dungeon, q)?.status === 'lost' ? 'failed' : 'resolved';
  if (quests.length) { await upsertQuests(cid, quests); await emitQuests(cid); }
}

/** The strand a dungeon quest belongs to. */
export const lineOfQuest = (dungeon: Dungeon, q: Pick<Quest, 'questlineId'>) => dungeon.questlines?.find(l => dungeonQuestlineId(dungeon.id, l.id) === q.questlineId);
/** This dungeon's quests among `quests`. */
export const questsOf = (dungeon: Dungeon, quests: Quest[]) => quests.filter(q => q.questlineId.startsWith(`${dungeon.id}:`));

/**
 * Records a fact against the dungeon and settles everything it meets: its strands' goals (a held creature waiting on a
 * fact arrives), and its open quests — whose goals' facts complete them. Emits `story_fact` for the Director
 * (session-processor/director.ts). No-op for a dungeon with no strands (arenas, dungeons generated before them).
 * Mutates and saves the dungeon.
 */
export async function recordFact(cid: string, dungeon: Dungeon, fact: DungeonFact): Promise<FactOutcome | null> {
  if (!dungeon.questlines?.length) return null;
  const facts = dungeon.facts ??= [];
  if (alreadyKnown(facts, fact)) return null;
  const recorded: RecordedFact = { ...fact, at: await getWorldTimeSecs(cid) };
  facts.push(recorded);
  const judged = recorded.kind === 'goal_met' ? { questlineId: recorded.questlineId, goalId: recorded.goalId, evidence: recorded.evidence } : undefined;
  const { met, blocked, closed } = settleGoals(dungeon, recorded.at, judged);
  // In a dungeon with phases, a boss held back is the climax's (Max, 2026-10-30): what brings it begins the climax, and
  // the boss arrives as it opens, after its lead-up (climax.ts) — never on the fact itself.
  const phased = !!phaseOf(dungeon);
  const arrived = (when: FactCondition) => conditionMet(when, facts);
  const bossDue = phased && (dungeon.pendingSpawns ?? []).some(p => p.statBlock.isBoss && p.when && arrived(p.when));
  const spawned = spawnPending(dungeon, arrived, p => phased && !!p.statBlock.isBoss);
  // A boss the story just brought on is built now, for whoever is here (dungeon/bossBuild.ts).
  if (spawned.length) void buildSpawnedBosses(cid, dungeon, spawned);
  // Authored "when this happens, that acts" (DungeonStory.triggers) — the engine fires them, never a model. They run
  // through the Director's toolkit, which imports this file, so they go out as an event (session.ts runs them).
  const triggered = (dungeon.story?.triggers ?? []).filter(t => !t.fired && conditionMet(t.when, facts));
  for (const t of triggered) t.fired = true;
  const phase = bossDue ? 'climax' : phaseAfter(dungeon, recorded, triggered, c => conditionMet(c, facts));
  if (phase) advancePhase(cid, dungeon, phase);

  const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
  const goalNote = (r: GoalRef) => { const line = dungeon.questlines!.find(l => l.id === r.questlineId)!; return { line, text: line.goals.find(g => g.id === r.goalId)!.text }; };
  const surfaced = noteInQuestLog(dungeon, quests, [...leadsFound(dungeon, recorded.at), ...met.map(goalNote)]);
  // A quest is done when every goal of its with a fact has had it; a strand closed closes its open quests with it.
  const beats: Quest[] = [];
  for (const q of questsOf(dungeon, quests).filter(q => q.status === 'open')) {
    for (const g of q.goals) if (g.status === 'open' && g.condition && conditionMet(g.condition, facts)) Object.assign(g, { status: 'met', at: recorded.at });
    const line = lineOfQuest(dungeon, q);
    const done = q.goals.some(g => g.condition) && q.goals.every(g => g.status === 'met' || !g.condition);
    if (done || (line && !isOpenLine(line))) { q.status = line?.status === 'lost' ? 'failed' : 'resolved'; beats.push(q); }
  }
  if (beats.length || surfaced.changed || met.length) {
    await upsertQuests(cid, quests);
    await emitQuests(cid, surfaced.added);
  }

  await saveDungeon(cid, dungeon);
  if (spawned.length) {
    logDebug(`[questlines] ${spawned.map(e => e.name).join(', ')} brought in by ${recorded.kind}`);
    broadcastDungeon(cid, dungeon);
    dungeonEvents.emit('creatures_spawned', { cid, dungeon, spawned });
  }
  if (met.length || beats.length || blocked.length) logDebug(`[questlines] ${recorded.kind}: goals met ${met.map(m => `${m.questlineId}/${m.goalId}`).join(', ') || '—'}; blocked ${blocked.map(m => `${m.questlineId}/${m.goalId}`).join(', ') || '—'}; quests done ${beats.map(b => b.id).join(', ') || '—'}`);
  const outcome = { fact: recorded, goals: met, beats, blocked };
  if (triggered.length) {
    logDebug(`[story] triggers fired by ${recorded.kind}: ${triggered.map(t => t.id).join(', ')}`);
    dungeonEvents.emit('story_triggers', { cid, dungeon, triggers: triggered });
  }
  dungeonEvents.emit('story_fact', { cid, dungeon, ...outcome });
  announceClosed(cid, dungeon, closed);
  return outcome;
}

/** Who tells a lead, when someone does: the creature whose discovery it waits on (dungeon/manifest.ts leadFact). Their
 * lead is found when they say it (`lead_told`), not when they are seen. */
export function toldBy(dungeon: Dungeon, lead: ThreadLead): string | undefined {
  const c = lead.condition;
  if (!('fact' in c) || c.fact !== 'entity_discovered' || !c.entityId) return undefined;
  const e = dungeon.entities.find(x => x.id === c.entityId);
  return e ? (e.type === 'creature' ? e.name : undefined) : dungeon.pendingSpawns?.find(p => p.statBlock.id === c.entityId)?.statBlock.name;
}

/** Leads (ThreadLead) the facts now find, marked found — each a note for its strand's quest log. */
function leadsFound(dungeon: Dungeon, at: number): { line: DungeonQuestline; text: string }[] {
  const facts = dungeon.facts ?? [];
  return (dungeon.questlines ?? []).filter(isOpenLine).flatMap(line => (line.leads ?? []).flatMap(l => {
    const met = toldBy(dungeon, l) ? facts.some(f => f.kind === 'lead_told' && f.leadId === l.id) : conditionMet(l.condition, facts);
    if (l.hitAt !== undefined || !met) return [];
    l.hitAt = at;
    return [{ line, text: l.note }];
  }));
}

/**
 * The party's notes as they go (Max, 2026-10-10): a lead found or a goal met is written into its strand's open quest.
 * A strand with none open gets one — the strand's name and the note, its goals the strand's still open — and a hidden
 * strand surfaces that way: heard of through a lead before its goal is reached, or, with no lead found first, at its goal
 * (Castle Black: the mace taken, and nothing in the quest log). Mutates `quests` and the strands; says what changed.
 */
export function noteInQuestLog(dungeon: Dungeon, quests: Quest[], notes: { line: DungeonQuestline; text: string }[]): { changed: boolean; added: { id: string; name: string }[] } {
  const date = new Date().toISOString().slice(0, 10);
  const added: { id: string; name: string }[] = [];
  for (const { line, text } of notes) {
    const lineId = dungeonQuestlineId(dungeon.id, line.id);
    const open = quests.find(q => q.questlineId === lineId && q.status === 'open');
    if (open) { if (!open.log.some(e => e.text === text)) open.log.push({ date, text }); continue; }
    if (!isOpenLine(line)) continue;
    // It stays open, gathering notes, until a Director quest takes its place or the strand closes. Closing on the
    // strand's next goal ended it at the first one and opened a second by the same name with the next note (Castle
    // Black test 2: two "The Tithe"s, and nothing open for the rescue after she was found).
    const id = quests.some(q => q.id === line.id) ? `${line.id}-${quests.length + 1}` : line.id;
    quests.push(newQuest({
      id, name: line.name, description: `- ${text}`, status: 'open', log: [], addedAt: date, sourceDungeonId: dungeon.id, questlineId: lineId,
      goals: line.goals.filter(g => g.status === 'open').map(({ id: gid, text: t, task }) => ({ id: gid, text: t, ...(task ? { task } : {}), status: 'open' as const })),
    }));
    line.questIds.push(id);
    line.revealed = true;
    added.push({ id, name: line.name });
  }
  return { changed: notes.length > 0, added };
}

/**
 * A turn's specifics onto the facts it caused (session.ts, once the narration's effects have landed): every fact
 * recorded since `from` with no account yet gets this one — the player's own words and how the narrator told it.
 * The outcome stays the engine's; the account is what the adaptation pass and the epilogue read.
 */
export async function accountForTurn(cid: string, dungeon: Dungeon, from: number, account: string): Promise<void> {
  const facts = dungeon.facts ?? [];
  let changed = false;
  for (const f of facts.slice(from)) if (!f.account) { f.account = account; changed = true; }
  if (changed) await saveDungeon(cid, dungeon);
}

/**
 * A player picked something up by the DM's tag rather than two-pass `take`: the line it came from leaves the
 * loot it was in (Castle Black: the pendant stayed "in the coffin" after Veronica pocketed it, and the DM kept
 * describing it there). Matches a contents line by item name, or a one-line loot by its own name.
 */
export function takeFromLoot(dungeon: Dungeon, room: DungeonRoom, itemName: string): string | undefined {
  const inside = (x: number, y: number) => inRoom(room, x, y);
  for (const loot of dungeon.entities) {
    if (loot.type !== 'loot' || !loot.discovered || !loot.contents?.length || !inside(loot.x, loot.y)) continue;
    const at = loot.contents.findIndex(line => sameItem(itemName, line));
    const index = at >= 0 ? at : loot.contents.length === 1 && sameItem(itemName, loot.name) ? 0 : -1;
    if (index < 0) continue;
    loot.contents = loot.contents.filter((_, i) => i !== index);
    return loot.id;
  }
  return undefined;
}

/** Items reached a player's inventory (effects.ts inventory_add — every pickup path): each leaves the loot it came
 * from in the player's room, and is recorded as held. */
export async function noteItemsHeld(cid: string, player: string, itemNames: string[]): Promise<void> {
  const dungeon = dungeonOf(cid, player);
  const pos = dungeon?.positions?.[player];
  if (!dungeon) return;
  const room = pos && roomAt(dungeon, pos.gx, pos.gy);
  const emptied = room ? itemNames.filter(name => takeFromLoot(dungeon, room, name)).length : 0;
  for (const item of itemNames) await recordFact(cid, dungeon, { kind: 'item_held', item, by: player });
  if (emptied) await saveDungeon(cid, dungeon);
}

/** An item left a player's hands (ITEM_REMOVE, a consumable used up). */
export async function noteItemGone(cid: string, player: string, item: string): Promise<void> {
  const dungeon = dungeonOf(cid, player);
  if (dungeon) await recordFact(cid, dungeon, { kind: 'item_gone', item, from: player });
}
