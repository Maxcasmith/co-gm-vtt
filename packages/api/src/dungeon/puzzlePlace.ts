// Puts a written puzzle (puzzleStage.ts) into the rooms — the engine's job, never the model's — and, once everything
// has ids (dungeon/index.ts), makes it the DungeonPuzzle the game plays (puzzle.ts).
//   - The anchor (puzzleAnchor.ts) is taken out of wherever it lay and locked in the last puzzle's container; a story
//     door's key now comes out of that container, so the door's lock points at it.
//   - Each earlier puzzle is a locked container in its own room; what it gives up is the next one's key, object or page,
//     with the next one's item options when it has them.
//   - A sealed room's last puzzle is its door: shut by the puzzle, opened (or carrying its solver through) by the answer.
//   - Clues with a puzzle lie beside it; the rest are hidden in rooms reached first; a first key lies with its holder.
import { randomUUID } from 'node:crypto';
import { PUZZLE_DIFFICULTY, type DungeonEntity, type DungeonPuzzle, type DungeonRoom, type ItemDocument, type PuzzleDifficulty, type PuzzleEffect, type PuzzleLayer } from 'shared';
import type { ManifestRoom } from './manifest.ts';
import type { Skeleton } from './manifestStages.ts';
import type { DraftLayer, WrittenPuzzle } from './puzzleStage.ts';

/** A placed puzzle, by name — resolvePuzzle turns it into the DungeonPuzzle the engine plays, once ids exist. */
export interface PuzzlePlan {
  templateId?: string; title: string; builder: string; why: string; difficulty: PuzzleDifficulty;
  /** What it guards, in a line, for the narrator and the Director. */
  guards: string;
  /** A sealed room's door label and the room behind it. */
  seal?: { label: string; beyond: string };
  layers: (Omit<DraftLayer, 'clues' | 'key' | 'yields' | 'room'> & { container?: string; keyLoot?: string; clues: string[] })[];
  documents: Record<string, ItemDocument>;
}

const HIDE_DC: Record<PuzzleDifficulty, number> = { easy: 8, medium: 11, hard: 14 };
const cap = (s: string) => s.replace(/^(a|an|the)\s+/i, '').replace(/^./, ch => ch.toUpperCase());
/** A clue's or link's title as written, first letter up — its item name and its document's key. */
const titled = (s: string) => s.trim().replace(/^./, ch => ch.toUpperCase());
const holds = (line: string, item: string) => { const a = line.toLowerCase(), b = item.toLowerCase(); return a.includes(b) || b.includes(a); };
/** Item options go in a container only for shapes that pick among things in hand. */
const carried = (l: DraftLayer) => l.optionsAreItems && ['choose-one', 'order', 'match', 'place-item'].includes(l.shape);

export function placePuzzle({ draft, difficulty, site }: WrittenPuzzle, s: Skeleton, rooms: ManifestRoom[]): PuzzlePlan {
  const room = (name: string) => rooms.find(r => r.name === name) ?? rooms[0]!;
  const taken = new Set(rooms.flatMap(r => (r.loot ?? []).map(l => l.name)));
  const unique = (name: string) => { let n = name, i = 2; while (taken.has(n)) n = `${name} (${i++})`; taken.add(n); return n; };
  const addLoot = (r: ManifestRoom, name: string, hideDC: number, contents: string[]) => { const n = unique(name); (r.loot ??= []).push({ name: n, hideDC, contents }); return n; };
  const documents: Record<string, ItemDocument> = {};
  const { anchor } = site;
  const nodeRooms = new Set(draft.layers.map(l => l.room));
  const clueRooms = site.near.filter(r => !nodeRooms.has(r));
  const hideIn = clueRooms.length ? clueRooms : site.near;
  let nextHide = 0;

  // The seal: a sealed room's door, named for what holds it.
  let seal: PuzzlePlan['seal'];
  if (anchor.kind === 'room') {
    const labels = new Set(rooms.flatMap(r => (r.doors ?? []).map(d => d.label)));
    let label = cap(draft.seal || 'Sealed door'), i = 2;
    while (labels.has(label)) label = `${cap(draft.seal || 'Sealed door')} (${i++})`;
    for (const [from, to] of [[anchor.near, anchor.room], [anchor.room, anchor.near]] as const) {
      const r = room(from);
      r.doors = [...(r.doors ?? []).filter(d => d.toRoom !== to), { toRoom: to, state: 'closed', label }];
    }
    seal = { label, beyond: anchor.room };
  }

  const layers: PuzzlePlan['layers'] = draft.layers.map((l, i) => {
    const last = i === draft.layers.length - 1, next = draft.layers[i + 1], prev = draft.layers[i - 1];
    const here = room(l.room);
    // Each file stored by its title: two clues with one title would overwrite each other, so a repeat is numbered.
    for (const c of l.clues) { let t = titled(c.title), n = 2; while (documents[t]) t = `${titled(c.title)} (${n++})`; c.title = t; documents[t] = { title: t, text: c.text }; }
    const clues = l.clues.map(c => c.title);
    if (l.yields?.text) documents[titled(l.yields.item)] = { title: titled(l.yields.item), text: l.yields.text };

    // Its container (none for a sealed room's door): what it gives up for the next, or the anchor itself.
    let container: string | undefined;
    if (!(last && seal)) {
      const inside = last ? [anchor.kind === 'room' ? '' : anchor.item] : [titled(l.yields?.item ?? ''), ...(next && next.shape !== 'use-key' && carried(next) && next.shape !== 'place-item' ? next.options : [])];
      container = addLoot(here, cap(l.object), -99, inside.filter(Boolean));
    }
    // Its own item options, when no container before it holds them: set out beside it. A placed object's decoys too.
    const fromPrev = prev && carried(l) && l.shape !== 'place-item' && l.shape !== 'use-key';
    const loose = l.shape === 'place-item' ? l.options.filter(o => o !== l.answer[0] || !prev) : !fromPrev && carried(l) ? l.options : [];
    if (loose.length) addLoot(here, `Set out by the ${cap(l.object).toLowerCase()}`, -99, loose);
    // Clues with the puzzle lie beside it; the rest are hidden in rooms reached first, spread across them.
    for (const c of l.clues) {
      if (c.withPuzzle) addLoot(here, cap(c.hidden || `Beside the ${l.object}`), -99, [titled(c.title)]);
      // In the room its text was written for; the round-robin only for a clue written before rooms were chosen.
      else addLoot(room(c.room && rooms.some(r => r.name === c.room) ? c.room : hideIn[nextHide++ % hideIn.length]!), cap(c.hidden || 'Tucked away'), HIDE_DC[difficulty], [titled(c.title)]);
    }
    // A first key lies with whoever holds it — "guarded". ponytail: in the holder's room, not on their body; a creature's
    // own carried loot would need a held-item model.
    let keyLoot: string | undefined;
    if (l.key) {
      const r = room(site.holderRooms[l.key.holder] ?? hideIn[0]!);
      const holder = s.creatures.find(x => x.id === l.key!.holder)?.name;
      keyLoot = addLoot(r, holder ? `${cap(holder)}'s keeping` : 'A hiding place', 10, [l.key.item]);
    }
    const { clues: _c, key: _k, yields: _y, room: _r, ...rest } = l;
    return { ...rest, clues, ...(container ? { container } : {}), ...(keyLoot ? { keyLoot } : {}) };
  });

  // The anchor leaves wherever it lay. A story door's key now comes out of the last container.
  if (anchor.kind !== 'room') {
    const lastBox = layers.at(-1)!.container!;
    for (const r of rooms) {
      for (const lootEntry of r.loot ?? []) {
        if (lootEntry.name === lastBox) continue;
        const before = lootEntry.contents?.length ?? 0;
        lootEntry.contents = (lootEntry.contents ?? []).filter(line => !holds(line, anchor.item));
        if (before && !lootEntry.contents.length) lootEntry.contents = ['nothing but dust'];
      }
    }
    if (anchor.kind === 'key') {
      for (const [from, to] of [anchor.door, [anchor.door[1], anchor.door[0]]] as const) {
        for (const d of room(from).doors ?? []) if (d.toRoom === to && d.keyName) d.keyName = lastBox;
      }
    }
  }

  // Clear before clever: each puzzle's spotlight leads its room, its danger told beside it.
  for (const l of draft.layers) {
    const here = room(l.room);
    const told = [l.spotlight, ...(l.stakes === 'lethal' && l.telegraph ? [l.telegraph] : [])];
    here.spotlight = [...told, ...(here.spotlight ?? [])].slice(0, 3);
    here.dressing = [...told, ...(here.dressing ?? []).filter(d => !told.includes(d))];
  }

  const guards = anchor.kind === 'room' ? `the way into ${anchor.room}, for "${anchor.thread.name}"` : `${anchor.item}, for "${anchor.thread.name}"`;
  return {
    ...(draft.templateId ? { templateId: draft.templateId } : {}), title: draft.title, builder: draft.builder, why: draft.why, difficulty, guards,
    ...(seal ? { seal } : {}), layers, documents,
  };
}

/** The plan made real once everything is placed (dungeon/index.ts): names become ids, its locks are set. Undefined
 * when what it stands on didn't survive placement. */
export function resolvePuzzle(plan: PuzzlePlan, entities: DungeonEntity[], rooms: DungeonRoom[]): DungeonPuzzle | undefined {
  const loot = (name?: string) => name ? entities.find(e => e.type === 'loot' && e.name === name) : undefined;
  const seal = plan.seal ? entities.find(e => e.type === 'door' && e.name === plan.seal!.label) : undefined;
  const beyond = plan.seal ? rooms.find(r => r.name === plan.seal!.beyond) : undefined;
  const layers: PuzzleLayer[] = [];
  let prevBox: DungeonEntity | undefined;
  for (const [i, l] of plan.layers.entries()) {
    const last = i === plan.layers.length - 1;
    const box = loot(l.container);
    const lock = box ?? (last ? seal : undefined);
    if (!lock) return undefined;
    // A use-key layer opens with its holder's key (the first) or what the puzzle before gave up.
    const source = l.shape === 'use-key' ? loot(l.keyLoot) ?? prevBox : undefined;
    if (lock.type === 'door') lock.doorState = source ? 'locked' : 'sealed';
    else lock.locked = true;
    if (source) { lock.requiresKeyId = source.id; if (l.keyLoot) source.hideDC = -99; }
    // A gate opened by a key may be picked or forced too — the party's alternative. The core, and any lock with no key,
    // answers only to the puzzle.
    if (l.role === 'core' || !source) lock.puzzleLock = true;
    else lock.lockpickDC = 15;
    const effect: PuzzleEffect = lock === seal && l.effect === 'transport' && beyond
      ? { kind: 'transport', to: { gx: beyond.x + Math.floor(beyond.width / 2), gy: beyond.y + Math.floor(beyond.height / 2) } }
      : { kind: 'open', targetId: lock.id };
    const { container: _c, keyLoot: _k, object: _o, optionsAreItems: _i, effect: _e, ...rest } = l;
    layers.push({ ...rest, id: `layer-${i + 1}`, lockId: lock.id, effect, hintsGiven: Math.min(PUZZLE_DIFFICULTY[plan.difficulty].upfrontHints, Math.max(0, l.hints.length - 1)) });
    prevBox = box;
  }
  return { id: randomUUID(), ...(plan.templateId ? { templateId: plan.templateId } : {}), title: plan.title, builder: plan.builder, why: plan.why, guards: plan.guards, difficulty: plan.difficulty, layers, revealed: [] };
}
