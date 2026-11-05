// The Director's toolkit (docs/DUNGEON-TOOLKIT.md Part 2): one handler per DirectorCommand, each acting on the live
// dungeon through the paths the game already has and answering one plain line for the narrator's "Game results"
// (prompts.ts withGameResults) — the table hears one reply. Story commands (MILESTONE, THREAD_RESOLVE)
// change no world, so they answer nothing. A command naming something that isn't there is dropped and logged.
import { randomUUID } from 'crypto';
import type { CampaignGenre, DirectorCommand, Dungeon, DungeonEntity, DungeonRoom, DungeonThread, FactCondition, Quest } from 'shared';
import { hasLineOfSight, closedDoorCells, CONDITIONS } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { getConfig, getWorldMeta, listCharacters, loadPartyAllies, readManifest, readQuests, removePartyAlly, saveDungeon, savePartyAllies, updateCharacter, upsertQuests, VISIBLE_QUEST_STATUSES } from '../storage.ts';
import { allyWaits } from '../recruit.ts';
import { io, campaignRoom, occupantsOf, playerSocketIds, PLAYER_SIGHT_RADIUS } from '../state.ts';
import { toSlug } from '../combat/dice.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { household, HOSTILITY_MAX } from './hostility.ts';
import { broadcastDungeon, resolveRoom, roomAt } from './index.ts';
import { findFreeCell, occupiedCells, pendingSpawnEntity, trapEffectFor } from './placer.ts';
import { addRoomDetail, isPartySide } from './narrateEvents.ts';
import { conditionMet, recordFact, sameItem, toldBy } from './facts.ts';
import { dungeonEvents, reacting } from './events.ts';
import { resolveCreatures } from './creatureResolve.ts';
import { generateCreaturePortraits } from './creaturePortraits.ts';
import { logDebug, logError } from '../logger.ts';
import { killOutsideFight } from '../combat/runtime/deathSaves.ts';
import { bypassPuzzle, hintPuzzle } from './puzzle.ts';
import { setRoomLook } from './roomLook.ts';
import { advancePhase } from './phase.ts';
import { readChecks } from './puzzleBypass.ts';
import { applyCondition, clearCondition } from '../combat/runtime/statusEffects.ts';

/** A deadly puzzle layer the party hasn't got past yet — the only time the Director's DAMAGE may kill. */
const deadlyPuzzleOpen = (d: Dungeon) => !!d.puzzle?.layers.some(l => l.stakes === 'lethal' && !l.solved);

type Cmd<K extends DirectorCommand['cmd']> = Extract<DirectorCommand, { cmd: K }>;

const roomOf = (d: Dungeon, id: string) => d.rooms.find(r => r.id === id);
const entityOf = (d: Dungeon, id: string, type?: DungeonEntity['type']) => d.entities.find(e => e.id === id && (!type || e.type === type));
const centre = (room: DungeonRoom) => ({ x: room.x + Math.floor(room.width / 2), y: room.y + Math.floor(room.height / 2) });
const placeLabel = (d: Dungeon, x: number, y: number) => resolveRoom(d, x, y).label;

/** Where `near` (a player's name or an entity id) stands, if it's inside `room` — else the room's centre. */
function anchorIn(d: Dungeon, room: DungeonRoom, near?: string): { x: number; y: number } {
  const pos = near ? d.positions?.[near] ?? (() => { const e = entityOf(d, near); return e && { gx: e.x, gy: e.y }; })() : undefined;
  return pos && roomAt(d, pos.gx, pos.gy)?.id === room.id ? { x: pos.gx, y: pos.gy } : centre(room);
}

/** Can any player standing in this dungeon see this cell? A MOVE never happens in front of anyone. */
function seenByAnyone(cid: string, d: Dungeon, x: number, y: number): boolean {
  const blocked = closedDoorCells(d);
  return occupantsOf(cid, d.id).some(name => {
    const p = d.positions?.[name];
    return !!p && Math.max(Math.abs(p.gx - x), Math.abs(p.gy - y)) <= PLAYER_SIGHT_RADIUS && hasLineOfSight(d.cells, p.gx, p.gy, x, y, blocked);
  });
}

/** Does a party member stand in this room? */
const partyIn = (cid: string, d: Dungeon, room: DungeonRoom) =>
  occupantsOf(cid, d.id).some(name => { const at = d.positions?.[name]; return !!at && roomAt(d, at.gx, at.gy)?.id === room.id; });

/** Ids a condition names that this dungeon doesn't hold — a beat must point at real things. The party's allies
 * count: one who joined here is off the map but still the one a "get her out" beat is about. */
function unknownIds(d: Dungeon, c: FactCondition, allies: ReadonlySet<string>): string[] {
  if ('all' in c) return c.all.flatMap(x => unknownIds(d, x, allies));
  if ('any' in c) return c.any.flatMap(x => unknownIds(d, x, allies));
  const known = new Set([...d.entities.map(e => e.id), ...(d.pendingSpawns ?? []).map(p => p.statBlock.id), ...d.rooms.map(r => r.id), ...allies]);
  const named = c as unknown as Record<string, unknown>;
  return ['entityId', 'roomId', 'doorId', 'lootId', 'trapId'].map(k => named[k]).filter((v): v is string => typeof v === 'string' && !known.has(v));
}

async function spawn(cid: string, d: Dungeon, c: Cmd<'SPAWN'>, adapter?: StoryProviderAdapter, genre?: CampaignGenre): Promise<string | null> {
  const room = roomOf(d, c.roomId);
  if (!room) return null;
  let blocks;
  if (c.held) {
    const held = d.pendingSpawns?.find(p => p.statBlock.id === c.held);
    if (!held) return null;
    d.pendingSpawns = d.pendingSpawns!.filter(p => p !== held);
    if (!d.pendingSpawns.length) delete d.pendingSpawns;
    blocks = [held.statBlock];
  } else if (c.concept && adapter) {
    // Commissioned: a catalogue template from the concept's type/size slot, renamed and tweaked, or a new block.
    const chars = await listCharacters(cid);
    const level = Math.max(1, Math.round(chars.reduce((n, ch) => n + (ch.level ?? 1), 0) / Math.max(1, chars.length)));
    const count = Math.max(1, Math.min(6, c.count ?? 1));
    blocks = await resolveCreatures(Array.from({ length: count }, () => ({ ...c.concept!, id: randomUUID() })), genre, `a party of ${chars.length} level ${level} player characters`, adapter);
  } else return null;

  const at = anchorIn(d, room, c.near);
  const placed: DungeonEntity[] = [];
  for (const block of blocks) {
    const cell = findFreeCell(room, at.x, at.y, occupiedCells(d), d.cells, block.size);
    if (!cell) break;
    const entity = pendingSpawnEntity({ roomId: room.id, statBlock: { ...block, ...(c.stance === 'party' ? { side: 'party' } : {}) } }, cell.x, cell.y);
    if (c.stance === 'surrendered') entity.surrendered = true;
    d.entities.push(entity);
    placed.push(entity);
  }
  if (!placed.length) return null;
  const config = await getConfig();
  void generateCreaturePortraits(placed, config, genre).catch(err => logError('toolkit:spawn:portraits', err));
  dungeonEvents.emit('creatures_spawned', { cid, dungeon: d, spawned: placed });
  const names = [...new Set(placed.map(e => e.name))].join(', ');
  return `${placed.length > 1 ? `${placed.length} creatures (${names})` : names} arrived in the ${room.name}${c.stance && c.stance !== 'hostile' ? `, ${c.stance === 'party' ? 'on the party\'s side' : c.stance}` : ''}`;
}

/** A thread by however a model named it: its id, the scene's whole label ("rescue 'The Miller's Daughter'" — 20b
 * copied it 2 runs in 3 and the resolve was dropped), or its name. */
export function threadOf(d: Dungeon, named: string): DungeonThread | undefined {
  const n = named.trim().toLowerCase();
  const head = n.split(/[\s'"]/)[0];
  return d.threads?.find(t => t.id === named) ?? d.threads?.find(t => t.id === head) ?? d.threads?.find(t => n.includes(t.name.toLowerCase()));
}

/**
 * Why a beat can't be posted, if it can't: one of its ways is already at the party's feet — something lying in plain
 * sight to take, or a room to walk into, where they stand, or an item they already carry — or asks for an item that exists nowhere. Castle
 * Black test 2's "The Guttering Flame" was a candle only a DETAIL had made: it couldn't be searched for, and picking it
 * up met the beat on the very next turn.
 */
export function beatProblem(d: Dungeon, c: FactCondition, partyRooms: ReadonlySet<string>, carried: readonly string[]): string | undefined {
  if ('all' in c || 'any' in c) {
    for (const x of 'all' in c ? c.all : c.any) { const why = beatProblem(d, x, partyRooms, carried); if (why) return why; }
    return undefined;
  }
  const loot = d.entities.filter(e => e.type === 'loot');
  if ((c.fact === 'item_held' || c.fact === 'item_gone') && c.item) {
    const held = carried.some(i => sameItem(c.item!, i));
    const lying = loot.filter(l => l.contents?.some(i => sameItem(c.item!, i)));
    if (!held && !lying.length) return `no "${c.item}" is anywhere — place it with LOOT first`;
    if (c.fact === 'item_held' && (held || lying.some(l => partyRooms.has(roomAt(d, l.x, l.y)?.id ?? '')))) return `"${c.item}" is already at hand`;
  }
  if (c.fact === 'room_entered' && c.roomId && partyRooms.has(c.roomId)) return 'the party is already there';
  // Finding something hidden here is still a search; taking what's in plain sight is not a quest.
  const near = c.fact === 'loot_taken' && d.entities.find(e => e.id === c.lootId);
  if (near && near.discovered && partyRooms.has(roomAt(d, near.x, near.y)?.id ?? '')) return `${near.name} is already at hand`;
  return undefined;
}

async function beat(cid: string, d: Dungeon, c: Cmd<'BEAT'>): Promise<void> {
  const thread = threadOf(d, c.threadId);
  if (thread?.status !== 'open') return;
  const unknown = unknownIds(d, c.condition, new Set((await loadPartyAllies(cid)).map(a => a.id)));
  if (!thread || unknown.length) { if (unknown.length) logDebug(`[toolkit] BEAT "${c.name}" names unknown ids ${unknown.join(', ')} — dropped`); return; }
  // A beat already met would resolve the moment it's written — that's a milestone to mark, not a quest to post.
  if (conditionMet(c.condition, d.facts ?? [])) return;
  const party = await listCharacters(cid);
  const partyRooms = new Set(party.flatMap(ch => { const at = d.positions?.[ch.name]; const room = at && roomAt(d, at.gx, at.gy); return room ? [room.id] : []; }));
  const problem = beatProblem(d, c.condition, partyRooms, party.flatMap(ch => (ch.inventory ?? []).map(i => i.name)));
  if (problem) { logDebug(`[toolkit] BEAT "${c.name}" refused — ${problem}`); return; }
  const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
  // A beat that "replaces" one takes its place below — the old aim moves into its notes. It never shows as done:
  // marking it resolved read as the quest finishing for no reason (Castle Black test 2, "The Tithe").
  // One open quest per thread: the one already open (the engine's notes — facts.ts noteInQuestLog — or a beat
  // nothing replaced) becomes this beat, its notes kept, its old aim moved into them.
  const open = quests.find(q => q.threadId === thread.id && q.sourceDungeonId === d.id && q.status === 'open');
  if (open) {
    open.log.unshift({ date: new Date().toISOString().slice(0, 10), text: open.description.replace(/^- /gm, '').replace(/\s+/g, ' ').trim() });
    Object.assign(open, { name: c.name, description: c.description, condition: c.condition });
    thread.revealed = true;
    await upsertQuests(cid, quests);
    io.to(campaignRoom(cid)).emit('quest:update', { quests, act: (await readManifest(cid))?.act ?? 1 });
    return;
  }
  const base = toSlug(c.name) || 'beat';
  const id = quests.some(q => q.id === base) ? `${base}-${quests.length + 1}` : base;
  const quest: Quest = {
    id, name: c.name, description: c.description, status: 'open', log: [], addedAt: new Date().toISOString().slice(0, 10),
    sourceDungeonId: d.id, threadId: thread.id, condition: c.condition,
  };
  quests.push(quest);
  thread.revealed = true;
  await upsertQuests(cid, quests);
  io.to(campaignRoom(cid)).emit('quest:update', { quests, act: (await readManifest(cid))?.act ?? 1, newQuests: [{ id, name: c.name }] });
}

async function resolveThread(cid: string, d: Dungeon, c: Cmd<'THREAD_RESOLVE'>): Promise<void> {
  const thread = threadOf(d, c.threadId);
  if (thread?.status !== 'open') return;
  thread.status = 'resolved';
  thread.outcome = c.outcome;
  logDebug(`[threads] ${thread.id} resolved: ${c.outcome} (${c.evidence})`);
  // Its open beats go with it — the story they were telling is over.
  const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
  const open = quests.filter(q => q.threadId === thread.id && q.sourceDungeonId === d.id && q.status === 'open');
  for (const q of open) q.status = 'resolved';
  if (open.length) {
    await upsertQuests(cid, quests);
    io.to(campaignRoom(cid)).emit('quest:update', { quests, act: (await readManifest(cid))?.act ?? 1 });
  }
  dungeonEvents.emit('thread_resolved', { cid, dungeon: d, thread });
  if (d.threads!.every(t => t.status === 'resolved')) dungeonEvents.emit('threads_resolved', { cid, dungeon: d });
}

/** One command. Returns its line for the narrator, or null (nothing to tell, or nothing done). */
async function run(cid: string, d: Dungeon, c: DirectorCommand, adapter?: StoryProviderAdapter, genre?: CampaignGenre): Promise<string | null> {
  switch (c.cmd) {
    case 'DOOR': {
      const door = entityOf(d, c.doorId, 'door');
      if (!door) return null;
      // Seen before it shuts: a closed door blocks the sight line to itself.
      const seen = seenByAnyone(cid, d, door.x, door.y);
      // A lock with no key is never shipped (dungeon/index.ts) — locking a keyless door seals it.
      door.doorState = c.state === 'locked' && !door.requiresKeyId ? 'sealed' : c.state;
      await recordFact(cid, d, { kind: 'door_state', doorId: door.id, state: door.doorState });
      // Where it is, and whether anyone can see it — out of sight it's at most a sound (Castle Black: the cellar door
      // closing far off was told as the oubliette gate slamming on the captive).
      return `the ${door.name === 'Door' ? 'door' : door.name.toLowerCase()} at ${placeLabel(d, door.x, door.y)} is now ${door.doorState}${seen ? '' : ' — out of the party\'s sight: at most they hear it, and only that door'}`;
    }
    case 'SPAWN': return spawn(cid, d, c, adapter, genre);
    case 'MOVE': {
      const e = entityOf(d, c.entityId, 'creature');
      const room = roomOf(d, c.roomId);
      if (!e || !room) return null;
      // In sight or not (Max, 2026-10-31: "if they just spawn in that's fine"): refusing it in sight left the climax's boss
      // two rooms off while the narrator had him step into the doorway. Seen, it's told.
      const cell = findFreeCell(room, centre(room).x, centre(room).y, occupiedCells(d, e), d.cells);
      if (!cell) { logDebug(`[toolkit] MOVE ${e.name} → ${room.name} refused: no free cell`); return null; }
      e.x = cell.x; e.y = cell.y;
      if (!seenByAnyone(cid, d, cell.x, cell.y)) return null;
      e.discovered = true;
      return `${e.name} comes into the ${room.name}`;
    }
    case 'STANCE': {
      const e = entityOf(d, c.entityId, 'creature');
      if (!e?.statBlock) return null;
      if (c.stance === 'fled') {
        d.entities = d.entities.filter(x => x !== e);
        if (d.positions) delete d.positions[e.id];
      } else {
        delete e.surrendered;
        if (c.stance === 'surrendered') e.surrendered = true;
        const { side, ...rest } = e.statBlock;
        // Hostile is hostility 20 (dungeon/hostility.ts): it attacks on sight, and a talker's household with it.
        if (c.stance === 'hostile') e.hostility = HOSTILITY_MAX;
        e.statBlock = c.stance === 'party' ? { ...rest, side: 'party' } : side && !isPartySide(side) ? { ...rest, side } : rest;
        // Turning hostile in sight of the party is a fight — the same aggro check a new arrival gets — and a talker's
        // household, held while it talked, comes with it.
        if (c.stance === 'hostile') dungeonEvents.emit('creatures_spawned', { cid, dungeon: d, spawned: [e, ...household(d, e)] });
      }
      await recordFact(cid, d, { kind: 'creature_stance', entityId: e.id, stance: c.stance });
      // Only what the party can see is the narrator's (Castle Black test 4 told the Solar's unseen attendant).
      if (!seenByAnyone(cid, d, e.x, e.y)) return null;
      return `${e.name} is now ${c.stance === 'party' ? 'on the party\'s side' : c.stance}`;
    }
    case 'PARTY_LEAVE': {
      const ally = (await loadPartyAllies(cid)).find(a => a.id === c.allyId);
      if (!ally) return null;
      // Parting inside the dungeon is staying here — on the map beside their owner, out of the party's fights. Not
      // npc_left: she hasn't left the castle (that would tick a "she gets out" milestone). A summon just ends.
      const owner = (await listCharacters(cid)).find(ch => ch.id === ally.ownerId)?.name;
      const at = owner ? d.positions?.[owner] : undefined;
      if (at && !ally.summonedBy && await allyWaits(cid, d, ally.id, at)) return `${ally.name} parts from the party and stays here, at ${placeLabel(d, at.gx, at.gy)}`;
      await removePartyAlly(cid, ally.id);
      await recordFact(cid, d, { kind: 'npc_left', entityId: ally.id });
      return `${ally.name} left the party`;
    }
    case 'LEAVE': {
      const e = entityOf(d, c.entityId, 'creature');
      if (!e) return null;
      const seen = seenByAnyone(cid, d, e.x, e.y);
      d.entities = d.entities.filter(x => x !== e);
      if (d.positions) delete d.positions[e.id];
      await recordFact(cid, d, { kind: 'npc_left', entityId: e.id });
      return seen ? `${e.name} has left the ${d.name}` : null;
    }
    case 'REVEAL': {
      const e = entityOf(d, c.entityId);
      if (!e || e.discovered) return null;
      e.discovered = true;
      await recordFact(cid, d, { kind: 'entity_discovered', entityId: e.id });
      return `${e.name} is revealed at ${placeLabel(d, e.x, e.y)}`;
    }
    case 'LOOT': {
      const existing = c.lootId ? entityOf(d, c.lootId, 'loot') : undefined;
      if (existing) { existing.contents = [...existing.contents ?? [], ...c.contents]; return seenByAnyone(cid, d, existing.x, existing.y) ? `${existing.name} now holds ${c.contents.join('; ')}` : null; }
      const room = c.roomId ? roomOf(d, c.roomId) : undefined;
      const cell = room && findFreeCell(room, centre(room).x, centre(room).y, occupiedCells(d), d.cells);
      if (!room || !cell) return null;
      const name = c.name?.trim() || c.contents[0] || 'something left behind';
      d.entities.push({ id: randomUUID(), type: 'loot', x: cell.x, y: cell.y, name, discovered: true, contents: c.contents });
      return partyIn(cid, d, room) ? `${name} is now in the ${room.name}, holding ${c.contents.join('; ')}` : null;
    }
    case 'TRAP': {
      const room = roomOf(d, c.roomId);
      const at = room && anchorIn(d, room, c.near);
      const cell = room && at && findFreeCell(room, at.x, at.y, occupiedCells(d), d.cells);
      if (!room || !cell) return null;
      const ability = (['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).find(a => a === c.save?.ability?.toLowerCase().slice(0, 3));
      d.entities.push({
        id: randomUUID(), type: 'trap', x: cell.x, y: cell.y, name: c.name, discovered: false, hideDC: 13,
        trap: trapEffectFor({ name: c.name, hideDC: 13, kind: c.kind, ...(ability && c.save ? { saveAbility: ability, dc: c.save.dc } : {}), ...(c.kind === 'damage' ? { damageFormula: c.effect } : {}) }),
      });
      return null; // a hidden trap is the narrator's secret until someone finds or springs it
    }
    case 'DISARM': {
      const trap = entityOf(d, c.trapId, 'trap');
      if (!trap) return null;
      d.entities = d.entities.filter(x => x !== trap);
      return trap.discovered ? `${trap.name} at ${placeLabel(d, trap.x, trap.y)} no longer threatens anyone` : null;
    }
    case 'BLOCK': {
      const room = roomOf(d, c.roomId);
      const at = room && anchorIn(d, room, c.near);
      const cell = room && at && findFreeCell(room, at.x, at.y, occupiedCells(d), d.cells);
      if (!room || !cell) return null;
      d.entities.push({ id: randomUUID(), type: 'object', x: cell.x, y: cell.y, name: c.what, discovered: true, cover: 'total' });
      return partyIn(cid, d, room) ? `${c.what} now blocks the way in the ${room.name}` : null;
    }
    case 'CLEAR': {
      const e = entityOf(d, c.entityId, 'object');
      if (!e) return null;
      d.entities = d.entities.filter(x => x !== e);
      return seenByAnyone(cid, d, e.x, e.y) ? `${e.name} no longer blocks the way` : null;
    }
    case 'DETAIL': {
      const room = roomOf(d, c.roomId);
      if (!room) return null;
      // Told now only where the party stands, and only on a player's turn; anywhere else it waits for the walk-in.
      // Castle Black test 3: a DETAIL in the Great Hall, told to a party in the pantry, came out as the kitchen's room
      // text again. Test 4: the dungeon's own DETAILs where the party stood, minutes after, re-told what the player had
      // just done ("the coffin lid grates back…" twice) — on its own the dungeon changes the room silently.
      // Seen into counts: test 4's oubliette, watched through its bars from the crypt, piled up five DETAILs for the
      // walk-in.
      const here = partyIn(cid, d, room) || seenByAnyone(cid, d, centre(room).x, centre(room).y);
      addRoomDetail(room, c.text, here);
      await recordFact(cid, d, { kind: 'room_changed', roomId: room.id, detail: c.text });
      return here && reacting.getStore() !== 'world' ? `in the ${room.name}: ${c.text}` : null;
    }
    case 'MILESTONE_LOST': {
      const m = threadOf(d, c.threadId)?.milestones.find(x => x.id === c.milestoneId);
      if (!m || m.hitAt !== undefined || m.lost) return null;
      m.lost = { at: await getWorldTimeSecs(cid), why: c.why };
      await saveDungeon(cid, d);
      return null;
    }
    case 'MILESTONE_ADD': {
      const thread = threadOf(d, c.threadId);
      if (thread?.status !== 'open' || !c.description.trim()) return null;
      const base = toSlug(c.description).slice(0, 32) || 'milestone';
      thread.milestones.push({ id: thread.milestones.some(m => m.id === base) ? `${base}-${thread.milestones.length + 1}` : base, description: c.description.trim(), fromPlay: true });
      await saveDungeon(cid, d);
      return null;
    }
    case 'MILESTONE': {
      const thread = threadOf(d, c.threadId);
      const m = thread?.milestones.find(x => x.id === c.milestoneId);
      if (!thread || !m || m.hitAt !== undefined) return null;
      await recordFact(cid, d, { kind: 'milestone', threadId: thread.id, milestoneId: c.milestoneId, evidence: c.evidence });
      return null;
    }
    case 'LEAD': {
      // Only a lead someone carries, still untold, in a strand still open — its note reaches the quest log by recordFact.
      const lead = d.threads?.filter(t => t.status === 'open').flatMap(t => t.leads ?? []).find(l => l.id === c.leadId);
      if (!lead || lead.hitAt !== undefined || !toldBy(d, lead)) return null;
      await recordFact(cid, d, { kind: 'lead_told', leadId: lead.id });
      return null;
    }
    // The quest log shows it (with a toast); told, its notes came out as narration — stale, and things unseen
    // (Castle Black test 4: "the key is in Boobarian's hand" after the gate was open).
    case 'BEAT': await beat(cid, d, c); return null;
    case 'THREAD_RESOLVE': await resolveThread(cid, d, c); return null;
    case 'RECORD': {
      // The story's memory of something no game event shows — read by the adaptation pass and the epilogue.
      await recordFact(cid, d, { kind: 'happened', text: c.text, involves: c.involves ?? [] });
      return null;
    }
    case 'MARK': {
      const char = (await listCharacters(cid)).find(ch => ch.name.toLowerCase() === c.who.toLowerCase());
      if (!char || !c.name?.trim() || !c.effect?.trim()) return null;
      await updateCharacter(cid, char.id, ch => ({ ...ch, marks: [...(ch.marks ?? []).filter(m => m.name !== c.name), { name: c.name, effect: c.effect, source: d.name }] }));
      const sid = playerSocketIds.get(char.id);
      if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
      return `${char.name} now bears ${c.name}: ${c.effect}`;
    }
    case 'DAMAGE': {
      // Out of a fight only (the Director never runs in one): never below 1 HP — the story wounds, it doesn't kill
      // outright. Except a deadly puzzle still unsolved (Max, 2026-10-29): `lethal` there kills, its danger told first.
      const char = (await listCharacters(cid)).find(ch => ch.name.toLowerCase() === c.who.toLowerCase());
      if (char && c.lethal && deadlyPuzzleOpen(d)) {
        await killOutsideFight(cid, char.id, c.type || 'a deadly mistake');
        return `${char.name} died`;
      }
      const amount = Math.max(0, Math.round(Number(c.amount) || 0));
      if (!char || !amount) return null;
      const hp = Math.max(1, (char.currentHp ?? char.maxHp ?? 1) - amount);
      await updateCharacter(cid, char.id, ch => ({ ...ch, currentHp: hp }));
      const sid = playerSocketIds.get(char.id);
      if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
      return `${char.name} took ${amount} ${c.type || ''} damage (now ${hp} HP)`.replace('  ', ' ');
    }
    case 'PUZZLE_BYPASS':
      return bypassPuzzle(cid, d, c.layerId, readChecks(c), c.how || 'another way', c.by, 'all');
    case 'PASSAGE': {
      // Whoever guards the way in lets the party by: they and their household stop barring it (hostility 0 — never
      // the party's side), and the story remembers why.
      const e = entityOf(d, c.entityId, 'creature');
      if (!e) return null;
      for (const x of [e, ...household(d, e)]) x.hostility = 0;
      await recordFact(cid, d, { kind: 'happened', text: `${e.name} let the party pass: ${c.why}`, involves: [e.id] });
      return `${e.name} lets the party pass (${c.why})`;
    }
    case 'HINT': return hintPuzzle(cid, d, c.who, c.how);
    case 'ROOM': {
      const room = roomOf(d, c.roomId);
      const air = c.air === 'clear' ? 'clear' as const : c.air ? { kind: c.air } : undefined;
      if (!room || !(c.light || c.tint || air)) return null;
      setRoomLook(cid, d, room, { ...(c.light ? { light: c.light } : {}), ...(/^#[0-9a-f]{6}$/i.test(c.tint ?? '') ? { tint: c.tint!.toLowerCase() } : {}), ...(air ? { air } : {}) });
      return `the ${room.name} changes: ${[c.light && `the light goes ${c.light}`, c.tint && 'its light takes a new colour', air && (air === 'clear' ? 'the air clears' : `${c.air} fills the air`)].filter(Boolean).join(', ')}`;
    }
    case 'EXIT': {
      const room = roomOf(d, c.roomId);
      if (!room) return null;
      room.wayOut = true;
      await recordFact(cid, d, { kind: 'happened', text: `A way out opened from the ${room.name}: ${c.how}`, involves: [] });
      return `a new way out opens from the ${room.name}: ${c.how}`;
    }
    case 'CLIMAX':
      return advancePhase(cid, d, 'climax') ? `the story reaches its peak: ${c.why}` : null;
    case 'THREAD_CHANGE': {
      // The answer opens a new question that outlives the dungeon: a campaign quest of its own, posted before the
      // thread resolves (its last one ends the dungeon's story).
      const thread = threadOf(d, c.threadId);
      if (thread?.status !== 'open' || !c.next?.name) return null;
      const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
      const base = toSlug(c.next.name) || 'thread';
      const id = quests.some(q => q.id === base) ? `${base}-${quests.length + 1}` : base;
      quests.push({ id, name: c.next.name, description: c.next.description, status: 'open', log: [{ date: new Date().toISOString().slice(0, 10), text: c.outcome }], addedAt: new Date().toISOString().slice(0, 10) });
      await upsertQuests(cid, quests);
      io.to(campaignRoom(cid)).emit('quest:update', { quests, act: (await readManifest(cid))?.act ?? 1, newQuests: [{ id, name: c.next.name }] });
      await resolveThread(cid, d, { cmd: 'THREAD_RESOLVE', threadId: c.threadId, outcome: c.outcome, evidence: c.evidence });
      return null;
    }
    case 'CONDITION': {
      // A lasting condition from the story (a fume that blinds, a curse that frightens) — or one lifted. Concentrating
      // and Flying are a spell's, never the story's.
      const char = (await listCharacters(cid)).find(ch => ch.name.toLowerCase() === c.who.toLowerCase());
      if (!char || !(CONDITIONS as readonly string[]).includes(c.condition) || c.condition === 'Concentrating' || c.condition === 'Flying') return null;
      if (c.remove) { await clearCondition(cid, char.id, c.condition); return `${char.name} is no longer ${c.condition}`; }
      await applyCondition(cid, char.id, c.condition, undefined);
      return `${char.name} is ${c.condition}`;
    }
  }
}

/** Runs the Director's commands in order against the live dungeon, saves and rebroadcasts it once, and returns the
 * narrator's lines. `adapter` commissions new stat blocks (SPAWN with a concept) — without one, a concept SPAWN is dropped. */
export async function runDirectorCommands(cid: string, dungeon: Dungeon, commands: DirectorCommand[], adapter?: StoryProviderAdapter): Promise<string[]> {
  const genre = (await getWorldMeta(cid))?.genre;
  const lines: string[] = [];
  for (const c of commands) {
    try {
      const line = await run(cid, dungeon, c, adapter, genre);
      logDebug(`[toolkit] ${c.cmd} ${JSON.stringify(c).slice(0, 200)} → ${line ?? '(nothing told)'}`);
      if (line) lines.push(line);
    } catch (err) { logError(`toolkit:${c.cmd}`, err); }
  }
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  return lines;
}

/**
 * A group walks out ([[DUNGEON_EXIT]]): the allies who joined them here leave with them (the freed captive is escorted
 * out — npc_left — and stays in the party until a PARTY_LEAVE), and their leaving is recorded. When it's the last
 * group out the story is over: every thread still open resolves as "Party abandoned mission" — the epilogue reads
 * what was and wasn't done from the milestones — and the last THREAD_RESOLVE ends the dungeon (threads_resolved).
 */
export async function leaveDungeon(cid: string, dungeon: Dungeon, leavers: string[], last: boolean, judge?: () => Promise<unknown>): Promise<void> {
  const allies = new Set((await loadPartyAllies(cid)).map(a => a.id));
  const left = new Set((dungeon.facts ?? []).flatMap(f => f.kind === 'npc_left' ? [f.entityId] : []));
  for (const f of [...dungeon.facts ?? []]) {
    if (f.kind === 'npc_joined' && leavers.includes(f.owner) && allies.has(f.entityId) && !left.has(f.entityId)) {
      await recordFact(cid, dungeon, { kind: 'npc_left', entityId: f.entityId });
    }
  }
  if (leavers[0]) await recordFact(cid, dungeon, { kind: 'party_exit', by: leavers[0] });
  if (!last) return;
  // The Director's last look first: a strand won on the way out (the mace carried into daylight) is judged, not abandoned.
  await judge?.();
  // A strand with every milestone reached or overtaken, one of them reached, is won: Castle Black 2026-10-19's miller's
  // daughter, walked out of the gate as her last milestone, came up "abandoned" on the congratulations screen.
  const open = (dungeon.threads ?? []).filter(t => t.status === 'open');
  await runDirectorCommands(cid, dungeon, open.map(t => {
    const hit = t.milestones.filter(m => m.hitAt !== undefined);
    const won = hit.length > 0 && t.milestones.every(m => m.hitAt !== undefined || m.lost);
    return { cmd: 'THREAD_RESOLVE', threadId: t.id, outcome: won ? hit.at(-1)!.description : 'Party abandoned mission', evidence: won ? 'every milestone reached' : 'the party left the dungeon' };
  }));
}
