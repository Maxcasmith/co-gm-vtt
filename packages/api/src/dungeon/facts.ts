// The engine's half of adaptive dungeon threads (docs/DUNGEON-TOOLKIT.md Part 1): every story-relevant thing that
// happens in a dungeon is recorded as a fact, and milestones and beats are met against the whole record — so
// something found before anyone knew it mattered still counts (Castle Black: the coffin and the mace were found
// before the old linear quest chain reached them, and the party had to ask for them to be marked).
import type { Dungeon, DungeonFact, DungeonRoom, DungeonThread, FactCondition, FactPattern, Quest, RecordedFact, ThreadLead } from 'shared';
import { inRoom } from 'shared';
import { readManifest, readQuests, saveDungeon, upsertQuests, VISIBLE_QUEST_STATUSES } from '../storage.ts';
import { io, campaignRoom, dungeonOf } from '../state.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { broadcastDungeon, roomAt } from './index.ts';
import { spawnPending } from './placer.ts';
import { buildSpawnedBosses } from './bossBuild.ts';
import { dungeonEvents } from './events.ts';
import { advancePhase, phaseAfter, phaseOf } from './phase.ts';
import { logDebug } from '../logger.ts';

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

/** What one new fact moved: milestones met, beats (quests) completed, held creatures brought in. */
export interface FactOutcome { fact: RecordedFact; milestones: { threadId: string; milestoneId: string }[]; beats: Quest[]; lost: { threadId: string; milestoneId: string }[] }

/**
 * Records a fact against the dungeon and settles everything it meets: open threads' milestones (a held creature
 * waiting on one arrives), and open beats — quests with a condition — which resolve themselves. Emits
 * `story_fact` for the Director (session-processor/director.ts). No-op for a dungeon with no threads (arenas,
 * dungeons generated before them). Mutates and saves the dungeon.
 */
export async function recordFact(cid: string, dungeon: Dungeon, fact: DungeonFact): Promise<FactOutcome | null> {
  if (!dungeon.threads?.length) return null;
  const facts = dungeon.facts ??= [];
  if (alreadyKnown(facts, fact)) return null;
  const recorded: RecordedFact = { ...fact, at: await getWorldTimeSecs(cid) };
  facts.push(recorded);

  const milestones: FactOutcome['milestones'] = [];
  for (const thread of dungeon.threads) {
    if (thread.status !== 'open') continue;
    for (const m of thread.milestones) {
      const judged = recorded.kind === 'milestone' && recorded.threadId === thread.id && recorded.milestoneId === m.id;
      if (m.hitAt !== undefined || m.lost || !(judged || (m.condition && conditionMet(m.condition, facts)))) continue;
      m.hitAt = recorded.at;
      milestones.push({ threadId: thread.id, milestoneId: m.id });
    }
  }
  // Milestones this fact made impossible (she died, so she can never walk out) — the Director settles a thread that
  // has nothing left to reach.
  const lost: FactOutcome['lost'] = [];
  for (const thread of dungeon.threads) {
    if (thread.status !== 'open') continue;
    for (const m of thread.milestones) {
      if (m.hitAt !== undefined || m.lost || !m.condition || !neverMet(m.condition, facts)) continue;
      m.lost = { at: recorded.at, why: 'what it needs can no longer happen' };
      lost.push({ threadId: thread.id, milestoneId: m.id });
    }
  }
  // In a dungeon with phases, a boss held back for a milestone is the climax's (Max, 2026-10-30): the milestone begins
  // it, and the boss arrives as it opens, after its lead-up (climax.ts) — never on the milestone itself.
  const phased = !!phaseOf(dungeon);
  const bossDue = phased && (dungeon.pendingSpawns ?? []).some(p => p.statBlock.isBoss && milestones.some(m => m.milestoneId === p.milestoneId));
  const spawned = milestones.flatMap(m => spawnPending(dungeon, m.milestoneId, p => phased && !!p.statBlock.isBoss));
  // A boss the story just brought on is built now, for whoever is here (dungeon/bossBuild.ts).
  if (spawned.length) void buildSpawnedBosses(cid, dungeon, spawned);
  // Authored "when this happens, that acts" (DungeonStory.triggers) — the engine fires them, never a model. They run
  // through the Director's toolkit, which imports this file, so they go out as an event (session.ts runs them).
  const triggered = (dungeon.story?.triggers ?? []).filter(t => !t.fired && conditionMet(t.when, facts));
  for (const t of triggered) t.fired = true;
  const phase = bossDue ? 'climax' : phaseAfter(dungeon, recorded, triggered, c => conditionMet(c, facts));
  if (phase) advancePhase(cid, dungeon, phase);

  const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
  const surfaced = noteInQuestLog(dungeon, quests, [...leadsFound(dungeon, recorded.at), ...milestones.map(m => {
    const thread = dungeon.threads!.find(t => t.id === m.threadId)!;
    return { thread, text: thread.milestones.find(x => x.id === m.milestoneId)!.description };
  })]);
  const beats = quests.filter(q => q.status === 'open' && q.sourceDungeonId === dungeon.id && q.condition && conditionMet(q.condition, facts));
  for (const beat of beats) beat.status = 'resolved';
  if (beats.length || surfaced.changed) {
    await upsertQuests(cid, quests);
    io.to(campaignRoom(cid)).emit('quest:update', { quests, act: (await readManifest(cid))?.act ?? 1, ...(surfaced.added.length ? { newQuests: surfaced.added } : {}) });
  }

  await saveDungeon(cid, dungeon);
  if (spawned.length) {
    logDebug(`[threads] ${spawned.map(e => e.name).join(', ')} brought in by ${milestones.map(m => m.milestoneId).join(', ')}`);
    broadcastDungeon(cid, dungeon);
    dungeonEvents.emit('creatures_spawned', { cid, dungeon, spawned });
  }
  if (milestones.length || beats.length) logDebug(`[threads] ${recorded.kind}: milestones ${milestones.map(m => `${m.threadId}/${m.milestoneId}`).join(', ') || '—'}; beats done ${beats.map(b => b.id).join(', ') || '—'}`);
  const outcome = { fact: recorded, milestones, beats, lost };
  if (triggered.length) {
    logDebug(`[story] triggers fired by ${recorded.kind}: ${triggered.map(t => t.id).join(', ')}`);
    dungeonEvents.emit('story_triggers', { cid, dungeon, triggers: triggered });
  }
  dungeonEvents.emit('story_fact', { cid, dungeon, ...outcome });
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
function leadsFound(dungeon: Dungeon, at: number): { thread: DungeonThread; text: string }[] {
  const facts = dungeon.facts ?? [];
  return (dungeon.threads ?? []).filter(t => t.status === 'open').flatMap(thread => (thread.leads ?? []).flatMap(l => {
    const met = toldBy(dungeon, l) ? facts.some(f => f.kind === 'lead_told' && f.leadId === l.id) : conditionMet(l.condition, facts);
    if (l.hitAt !== undefined || !met) return [];
    l.hitAt = at;
    return [{ thread, text: l.note }];
  }));
}

/**
 * The party's notes as they go (Max, 2026-10-10): a lead found or a milestone met is written into its strand's open
 * quest-log entry. A strand with none open gets one — the thread's name and the note — and a hidden strand surfaces
 * that way: heard of through a lead before its milestone is reached, or, with no lead found first, at its milestone (Castle Black: the mace taken, and nothing
 * in the quest log). Mutates `quests` and the threads; says what changed.
 */
export function noteInQuestLog(dungeon: Dungeon, quests: Quest[], notes: { thread: DungeonThread; text: string }[]): { changed: boolean; added: { id: string; name: string }[] } {
  const date = new Date().toISOString().slice(0, 10);
  const added: { id: string; name: string }[] = [];
  for (const { thread, text } of notes) {
    const open = quests.find(q => q.threadId === thread.id && q.sourceDungeonId === dungeon.id && q.status === 'open');
    if (open) { if (!open.log.some(e => e.text === text)) open.log.push({ date, text }); continue; }
    // No condition of its own: it stays open, gathering notes, until a Director beat takes its place or the thread
    // ends. Closing on the thread's next milestone ended it at the first one and opened a second by the same name
    // with the next note (Castle Black test 2: two "The Tithe"s, and nothing open for the rescue after she was found).
    const id = quests.some(q => q.id === thread.id) ? `${thread.id}-${quests.length + 1}` : thread.id;
    quests.push({ id, name: thread.name, description: `- ${text}`, status: 'open', log: [], addedAt: date, sourceDungeonId: dungeon.id, threadId: thread.id });
    thread.revealed = true;
    added.push({ id, name: thread.name });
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
