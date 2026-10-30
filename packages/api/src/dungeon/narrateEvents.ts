// Deterministic dungeon narration — the zero-LLM trunk. Search outcomes are assembled straight
// from what's already stored on the dungeon (discovered entities, hiddenDressing text), never
// rephrased. Room entry is the one exception: a room's unannounced details (room.pending) are
// written up by the roomDescription model (runtime.ts's describeRoom), with fallbackRoomText
// below as the no-model path. The closed-world LLM pathway (buildDungeonNarrationPrompt) only
// fires for turns these can't fully cover.
import type { DungeonEntity, DungeonRoom } from 'shared';
import { inRoom } from 'shared';

/** A hiddenDressing entry — same discovery gate as DungeonEntity, but text-only. */
export type HiddenDressing = NonNullable<DungeonRoom['hiddenDressing']>[number];

// What a Perception/Investigation roll turned up: an entity, a hidden dressing detail, or nothing.
export type SearchFind = DungeonEntity | HiddenDressing | null;

function isEntity(found: DungeonEntity | HiddenDressing): found is DungeonEntity {
  return 'type' in found;
}

// What the party hasn't been told about this room yet. Rooms saved before `pending` existed read as
// "unvisited = its whole dressing, visited = nothing", so old dungeons need no migration.
export function pendingOf(room: DungeonRoom): string[] {
  return room.pending ?? (room.visited ? [] : [...(room.dressing ?? [])]);
}

// Something lasting changed in the room (a body, a sprung trap, a DM-narrated change): it joins the
// room's established facts (dressing — what the DM's floor plan reads). One the party `witnessed` (they
// killed it, sprang it, were told it just now) is never told again; anything else waits for the next
// entry. Castle Black test 3: every walk back into a room re-told the bodies the party had left there.
// Seeds pending first, or an unvisited legacy room would lose its dressing to the new line.
export function addRoomDetail(room: DungeonRoom, text: string, witnessed: boolean): void {
  room.pending = witnessed ? pendingOf(room) : [...pendingOf(room), text];
  room.dressing = [...(room.dressing ?? []), text];
}

/** A creature on the party's side (a captive to rescue) or one that surrendered never starts a fight with them. */
/** A side naming the party — 'party', or the builder's own spelling of it ("The party", "the Party"). */
export const isPartySide = (side?: string) => !!side && /^(the )?party$/i.test(side.trim());
export const onPartySide = (entity: DungeonEntity) => !!entity.surrendered || isPartySide(entity.statBlock?.side);

/** How a creature stands toward the party, for the narrators: room text only runs outside a fight, so a
 * hostile one in the room is one whose aggro hasn't reached the party yet. */
export const creatureStance = (entity: DungeonEntity) =>
  entity.surrendered ? 'has surrendered' : onPartySide(entity) ? 'not hostile' : "hostile, but hasn't noticed the party yet";

/** Rendering a room: at most two spotlights — whoever's here (one on the party's side first), then the details the
 * story flagged (`DungeonRoom.spotlight`); `rest` is everything else to light, `others` the creatures past two. */
export function spotlightOf(flagged: string[] | undefined, items: string[], creatures: string[]) {
  const who = [...creatures].sort((x, y) => +x.includes("hasn't noticed") - +y.includes("hasn't noticed"));
  const what = items.filter(i => flagged?.includes(i)).slice(0, Math.max(0, 2 - who.length));
  return { spot: [...who.slice(0, 2), ...what], hasWho: who.length > 0, rest: items.filter(i => !what.includes(i)), others: who.slice(2) };
}


// The no-model room text, one per line: the spotlit details, the stored description (first entry only), then the
// rest — the caller adds who's in the room the same way. Null = nothing to say, so the caller stays silent.
export function fallbackRoomText(room: DungeonRoom, items: string[], firstEntry: boolean): string | null {
  const spot = items.filter(i => room.spotlight?.includes(i));
  const lines = [...spot, ...(firstEntry && room.description ? [room.description] : []), ...items.filter(i => !spot.includes(i))];
  return lines.length ? lines.join('\n') : null;
}

// The room's floor plan in words: its shape (buildingLayout.ts ROOM_SHAPES) as the layout recorded it, or for a room laid
// out before shapes were recorded, read from the carved cells — one corner gone is an L, two on one side a T, two
// opposite a Z. Then how big it feels and its sky. Words only, never feet — a number handed to the
// room-entry model got read out — and no exits: it copied them in as a list (local model, 2026-10-27).
const SHAPE_WORDS: Record<NonNullable<DungeonRoom['shape']>, string> = { L: 'L-shaped', T: 'T-shaped', Z: 'Z-shaped', C: 'U-shaped', P: 'P-shaped', '+': 'cross-shaped' };

export function roomLayout(room: DungeonRoom, cells: number[][]): string {
  const floor = (x: number, y: number) => cells[y]?.[x] === 1 && inRoom(room, x, y);
  const { x, y, width: w, height: h } = room;
  const [nw, ne, sw, se] = [floor(x, y), floor(x + w - 1, y), floor(x, y + h - 1), floor(x + w - 1, y + h - 1)].map(f => !f);
  const cut = [nw, ne, sw, se].filter(Boolean).length;
  let area = 0;
  for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) if (floor(cx, cy)) area++;
  const size = area <= 16 ? 'cramped' : area <= 49 ? 'modest' : area <= 100 ? 'large' : 'vast';
  const shape = room.isHallway ? 'a long, narrow passage'
    : room.shape ? `${size}, ${SHAPE_WORDS[room.shape]}`
    : cut === 1 ? `${size}, L-shaped`
    : cut === 2 && ((nw && se) || (ne && sw)) ? `${size}, Z-shaped`
    : cut === 2 ? `${size}, T-shaped`
    : `${size}, ${Math.max(w, h) >= 2 * Math.min(w, h) ? 'long and rectangular' : 'roughly square'}`;
  return [
    shape,
    ...(room.exposure === 'open' ? ['open to the sky'] : room.exposure === 'windowed' ? ['windowed'] : []),
  ].join('; ');
}

// Longest a VDM reply runs. Players tuned out longer room texts as a constant stream of narration (get-famous-or-die-trying
// 2026-10-26); the local model overshoots a prompt cap with a full room, so capWords holds it.
export const VDM_WORDS = 70;

// Whole sentences up to `max` words — the first always stays, so a reply is never emptied.
export function capWords(text: string, max: number): string {
  let words = 0;
  return text.split(/(?<=[.!?…]["”’]?)\s+/).filter((s, i) => (words += s.split(/\s+/).length) <= max || i === 0).join(' ');
}

// ponytail: fixed phrasings, one per outcome — a miss rotates over three so repeated failed
// searches don't read as a stuck record. Never states WHY something is there; that's lore, and
// lore is the LLM pathway's job (and only from seeded facts).
const MISSES = ['finds nothing.', 'turns up nothing here.', 'searches, and finds only silence.'];

// Belt-and-suspenders: the manifest prompt instructs traps' flavor "name" to never contain a DC
// or skill (see dungeon/manifest.ts), but that's a model instruction, not a guarantee — strip a
// leaked "(DC 14 Athletics ...)"-shaped aside before it ever reaches a player.
function stripMechanics(text: string): string {
  return text.replace(/\(?\bDC\s*\d+[^.()]*\)?/gi, '').replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
}

export function templateSearchResult(characterName: string, found: SearchFind): string {
  if (!found) return `${characterName} ${MISSES[Math.floor(Math.random() * MISSES.length)]}`;
  if (!isEntity(found)) return `${characterName} notices ${found.text}`;

  switch (found.type) {
    case 'creature': return `${characterName} spots ${found.name} — it has not been noticed before now.`;
    // Contents ride along so the player knows what's there without asking "what's inside?" first.
    case 'loot': return `${characterName} finds ${lootLine(found)}`;
    // Explicitly "before it triggers" — this is a Perception/Investigation spot, not a trigger.
    // Read on its own ("spots a trap: the door slams shut") it sounded like the trap had already
    // gone off, which then read as a second, unexplained trigger once the real one fired later.
    case 'trap': return `${characterName} spots a trap before it triggers: ${stripMechanics(found.name)}.`;
    case 'object': return `${characterName} makes out ${found.name}.`;
    // Doors are never hidden (discovered: true, no hideDC — see toggleDoor's doc), so this never
    // actually fires; here only to keep the switch exhaustive.
    case 'door': return `${characterName} makes out a door.`;
    // Stairs are also always discovered: true, no hideDC — see useStairs' doc. Never fires either.
    case 'stairs': return `${characterName} makes out a stairwell.`;
  }
}

// "Tack Locker: silver horseshoes; 12 gold pieces." — one trailing stop, even when the last item brings its own.
const lootLine = (loot: DungeonEntity) =>
  `${loot.contents?.length ? `${loot.name}: ${loot.contents.join('; ')}` : loot.name}`.replace(/[.\s]*$/, '.');

// A whole search's finds as one reply that names the searcher once: the loot under one "finds", then anything else
// as "Also notices…" (get-famous-or-die-trying 2026-10-26: "Rei Sato finds… Rei Sato finds… Rei Sato notices…").
export function templateSearchResults(characterName: string, finds: SearchFind[]): string {
  if (!finds.length) return templateSearchResult(characterName, null);
  const loot = finds.filter((f): f is DungeonEntity => !!f && isEntity(f) && f.type === 'loot');
  const rest = finds.filter(f => !loot.includes(f as DungeonEntity)).map(f => templateSearchResult(characterName, f));
  const lines = [...loot.map((l, i) => i ? lootLine(l) : templateSearchResult(characterName, l)), ...rest];
  return lines.map((l, i) => i && l.startsWith(`${characterName} `) ? `Also ${l.slice(characterName.length + 1)}` : l).join('\n');
}
