// The manifest's floor plan (stage B, run by fetchManifest — see manifestStages.ts): the rooms and how they connect,
// drawn to hold the skeleton, each in a phase with its own image. The engine finishes the wiring (wire) and keeps one
// way in through the entrance's guardian (wayInGaps, funnel).
import { ROOM_EXPOSURES } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';
import { MAX_LINKS } from './buildingLayout.ts';
import {
  PHASES, PHASE_ORDER, WAY_IN, castLines, linksOf, waysIn, gaps, list, obj, phaseLines, stageContext, str, threadLines,
  type PhaseDesign, type PlanRoom, type Progress, type Skeleton, type StageContext,
} from './manifestStages.ts';

function floorPlanPrompt(c: StageContext, s: Skeleton, phases: PhaseDesign[]): string {
  const [min, max] = c.roomRange;
  const searched = s.leads.filter(l => l.carrier === 'search');
  return `${stageContext(c)}
The story, as the team has written it:
${threadLines(s)}
Who and what it needs somewhere to be:
${castLines(s)}${searched.length ? `\nThings a close search of some room should turn up:\n${searched.map(l => `- ${l.note}`).join('\n')}` : ''}
${phases.length ? `The phases of the adventure (each spans one or more rooms). ${PHASE_ORDER}\n${phaseLines(phases)}\n` : ''}
YOUR JOB: the floor plan — the ${min}-${max} ROOMS of this place and how they connect. A room is any distinct PLACE a party can stand in, indoors or out: a street, a courtyard, a cave chamber and a kitchen are all rooms. Give the story's cast and things fitting places to be (where a captive is kept, where a relic is guarded, where the villain rules) — but someone else decides exactly who goes where.

Return ONLY JSON:
{ "rooms": [{
  "name": "string — plain functional name",
  "purpose": "one or two sentences — what this room is for, what it holds and what goes on in it. The members after you write its description, contents and furniture from this, so be specific.",
  "phase": "${PHASES.map(p => p.id).join('|')}|between — the phase of the adventure this room serves, or between for a room that only joins others (a hallway, a landing)",
  "signature": "one striking, concrete image only THIS room has — what it is remembered by. Every room's is different: no two rooms share a motif.",
  "size": "small|medium|large",
  "role": "entrance|exit — omit for a normal room. Usually one of each, sometimes more.",
  "exposure": "open|windowed|enclosed — how much sky it gets. open: under the open sky (a courtyard, yard, roofless ruin, street, clearing). windowed: indoors with windows, skylights or arrow-slits. enclosed: no daylight at all (a cellar, crypt, inner corridor, cave, sealed vault).",
  "isHallway": "boolean — true if its job is passage (a corridor or hallway) rather than a destination. Never for a stairwell.",
  "floor": "number — omit for a single-floor place. 0 or omitted = ground floor, negative = basement, positive = upper floors. The ${min}-${max} rooms are spread across the floors, never added per floor.",
  "isStairwell": "boolean — multi-floor only: this room IS the vertical link between two floors. Always a fixed 2x2 passage, never a destination.",
  "stairsTo": "string — isStairwell rooms only: the EXACT name of the isStairwell room on the adjacent floor it links to. Every floor change needs exactly one such pair, naming each other.",
  "connectsTo": "string[] — REQUIRED. The rooms on THIS SAME FLOOR this one opens straight onto. Every room must be reachable from the entrance through these (and stair pairs)."
}] }

Give the entrance, challenge and climax phases at least one room each (the setback and reward may happen inside other phases' rooms). ${WAY_IN} Rooms are the REAL rooms a place of this exact type would have — plain functional names even where the phase they serve is strange, never evocative diction (write "Chapel", never "Weeping Narthex"; "Cave Chamber", never "Hall of Whispering Bones"). Repeated room types take a letter or number the way a real place would ("Cell A", "Cell B"). Rooms open onto each other as much as onto hallways: a hallway joins a few rooms, never every room, and most rooms open onto two or more others, so there is more than one way around. Only go multi-floor when the place really would be.${c.crawl ? `
This place is the whole game, so it is larger than life: the rooms such a place would have, and below, behind and beyond them what its story has dug, built or grown — cellars, tunnels, hidden chambers, older ruins underneath — each still named plainly. Never pad it with copies of the same room.` : ''}
A ROOM IS A PLACE, NEVER A THING: a wrecked cart, a statue or an overturned wagon stands IN a room. A vehicle is a room only when the party walks around inside a large one (a ship's deck). Two rooms connect only where a person could really walk straight from one into the other.`;
}

/** Room names reachable from the entrance through connectsTo and stair pairs, both ways. */
export function reachable(rooms: { name: string; role?: string; connectsTo?: string[]; stairsTo?: string }[]): Set<string> {
  const near = linksOf(rooms);
  const start = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  const seen = new Set(start ? [start.name] : []);
  for (const name of seen) for (const n of near.get(name) ?? []) seen.add(n);
  return seen;
}

/** What breaks the one way in (WAY_IN): the entrance phase is 1-3 rooms, holds the entrance, and opens onward through one. */
export function wayInGaps(rooms: PlanRoom[]): string[] {
  const zone = rooms.filter(r => r.phase === 'entrance');
  const entrance = rooms.find(r => r.role === 'entrance');
  const open = waysIn(rooms);
  return [
    zone.length > 3 && `${zone.length} rooms serve the entrance phase — give it 2-3: the entrance, then the guardian's room.`,
    zone.length === 1 && `Only "${zone[0]!.name}" serves the entrance phase — give it 2-3 rooms: the entrance where the party arrives, then the guardian's room past it.`,
    open.length === 1 && open[0]!.role === 'entrance' && zone.length > 1 && `The entrance "${open[0]!.name}" itself opens onward — the guardian's room past it must be the only way on.`,
    entrance && entrance.phase !== 'entrance' && `The entrance "${entrance.name}" must serve the entrance phase.`,
    rooms.filter(r => r.role === 'entrance').length > 1 && 'Give the place ONE entrance room.',
    open.length > 1 && `Only one entrance-phase room may open onto rooms of other phases — the guardian's, the one way in. ${open.map(r => `"${r.name}"`).join(', ')} all do: keep one, and reach the rest of the place only through it.`,
  ].filter((x): x is string => !!x);
}

/**
 * The plan made to have one way in, when the model never managed it: the entrance-phase room with the most links
 * onward is the guardian's; every other one keeps only its links inside the entrance, and a room that leaves cut off
 * opens onto the guardian's room instead.
 */
export function funnel(rooms: PlanRoom[]): PlanRoom[] {
  const entrance = rooms.find(r => r.role === 'entrance');
  if (entrance && !rooms.some(r => r.phase === 'entrance')) entrance.phase = 'entrance';
  const zone = new Set(rooms.filter(r => r.phase === 'entrance').map(r => r.name));
  const near = linksOf(rooms);
  const onward = (r: PlanRoom) => [...near.get(r.name)!].filter(n => !zone.has(n)).length;
  const open = waysIn(rooms, near).sort((a, b) => onward(b) - onward(a) || Number(a === entrance) - Number(b === entrance));
  const guardian = open[0];
  if (!guardian || open.length < 2) return rooms;
  const byName = new Map(rooms.map(r => [r.name, r]));
  for (const r of open.slice(1)) {
    for (const n of near.get(r.name)!) {
      if (zone.has(n)) continue;
      const other = byName.get(n)!;
      r.connectsTo = r.connectsTo.filter(x => x !== n);
      other.connectsTo = other.connectsTo.filter(x => x !== r.name);
      if (r.stairsTo === n) { delete r.stairsTo; delete r.isStairwell; }
      if (other.stairsTo === r.name) { delete other.stairsTo; delete other.isStairwell; }
    }
  }
  const reached = reachable(rooms);
  // Same floor only — a floor cut off is wire's, with a stair pair.
  for (const r of rooms) if (!reached.has(r.name) && (r.floor ?? 0) === (guardian.floor ?? 0)) { r.connectsTo.push(guardian.name); guardian.connectsTo.push(r.name); }
  return reachable(rooms).size === rooms.length ? rooms : wire(rooms);
}


// connectsTo made two-way (the model often names a link from one side only), so a hub is counted by every link it has.
function linked(rooms: PlanRoom[]): PlanRoom[] {
  const near = linksOf(rooms.map(r => ({ name: r.name, connectsTo: r.connectsTo })));
  for (const r of rooms) r.connectsTo = [...near.get(r.name)!];
  return rooms;
}

const hubGaps = (rooms: PlanRoom[]) => linked(rooms).filter(r => r.connectsTo.length > MAX_LINKS).map(r =>
  `"${r.name}" opens onto ${r.connectsTo.length} rooms — no room opens onto more than ${MAX_LINKS}: let some of those open onto each other instead.`);

/**
 * The hubs taken apart, when the model never managed it (hubGaps): a room past MAX_LINKS keeps the links it needs (the
 * entrance phase's, stairwells, hallways) and the first others, and every room beyond opens onto the least-linked room
 * it kept instead — one of the same phase first. The entrance phase is never touched, so the way in stays one.
 */
export function unhub(rooms: PlanRoom[]): PlanRoom[] {
  linked(rooms);
  const byName = new Map(rooms.map(r => [r.name, r]));
  const fixed = (r: PlanRoom) => r.phase === 'entrance' || !!r.isStairwell || !!r.isHallway;
  for (const hub of rooms) {
    if (hub.connectsTo.length <= MAX_LINKS) continue;
    const near = hub.connectsTo.map(n => byName.get(n)!).sort((a, b) => Number(fixed(b)) - Number(fixed(a)));
    const kept = near.slice(0, MAX_LINKS), moved = near.slice(MAX_LINKS).filter(r => !fixed(r));
    const hosts = kept.filter(r => !fixed(r));
    if (!hosts.length) continue;
    for (const r of moved) {
      const host = [...hosts].sort((a, b) => Number(b.phase === r.phase) - Number(a.phase === r.phase) || a.connectsTo.length - b.connectsTo.length)[0]!;
      hub.connectsTo = hub.connectsTo.filter(n => n !== r.name);
      r.connectsTo = r.connectsTo.filter(n => n !== hub.name);
      if (!r.connectsTo.includes(host.name)) { r.connectsTo.push(host.name); host.connectsTo.push(r.name); }
    }
  }
  return rooms;
}

function readFloorPlan(c: StageContext, raw: unknown): { rooms: PlanRoom[]; found: string[] } {
  const found: string[] = [];
  const rooms: PlanRoom[] = list<Record<string, unknown>>(obj(raw).rooms).map(r => ({
    name: str(r.name), purpose: str(r.purpose), signature: str(r.signature),
    phase: [...PHASES.map(p => p.id), 'between' as const].find(p => p === r.phase) ?? 'between',
    size: (['small', 'medium', 'large'] as const).find(s => s === r.size) ?? 'medium',
    connectsTo: list<unknown>(r.connectsTo).map(str).filter(Boolean),
    ...(r.role === 'entrance' || r.role === 'exit' ? { role: r.role } : {}),
    ...(typeof r.floor === 'number' && Number.isInteger(r.floor) && r.floor !== 0 ? { floor: r.floor } : {}),
    ...(r.isHallway === true ? { isHallway: true } : {}),
    ...(r.isStairwell === true ? { isStairwell: true } : {}),
    ...(str(r.stairsTo) ? { stairsTo: str(r.stairsTo) } : {}),
    ...(ROOM_EXPOSURES.includes(r.exposure as never) ? { exposure: r.exposure as string } : {}),
  }));
  // The range is a target, not a wall: two either side is still the place the plan describes.
  const [min, max] = c.roomRange;
  if (rooms.length < min - 2 || rooms.length > max + 2) found.push(`Write ${min}-${max} rooms (you wrote ${rooms.length}).`);
  const byName = new Map(rooms.map(r => [r.name, r]));
  if (byName.size !== rooms.length || rooms.some(r => !r.name)) found.push('Every room needs its own unique name.');
  if (!rooms.some(r => r.role === 'entrance') && rooms[0]) rooms[0].role = 'entrance';
  for (const p of ['entrance', 'challenge', 'climax'] as const) if (!rooms.some(r => r.phase === p)) found.push(`No room serves the ${p} phase.`);
  const sigs = rooms.filter(r => !r.isStairwell).map(r => r.signature.toLowerCase());
  if (sigs.some(x => !x)) found.push('Every room but a stairwell needs its "signature".');
  else if (new Set(sigs).size !== sigs.length) found.push('Two rooms share a signature — each room needs its own.');
  for (const r of rooms) {
    if (!r.purpose) found.push(`"${r.name}" has no purpose.`);
    // Format, not content: a link to no room, or across floors (20b wrote these into both Castle Black tries), is
    // dropped — floors join only by stair pairs. A room that leaves cut off is the gap the walk below names.
    r.connectsTo = r.connectsTo.filter(n => byName.has(n) && n !== r.name && (byName.get(n)!.floor ?? 0) === (r.floor ?? 0));
  }
  return { rooms, found };
}

function checkFloorPlan(c: StageContext) {
  return (raw: unknown): PlanRoom[] | string => {
    const { rooms, found } = readFloorPlan(c, raw);
    // How rooms join is geometry, and the engine's to finish: 20b wired floors wrong in four Castle Black and keep tries
    // in five (2026-10-23), each a whole dungeon lost to the generic one. The way in is the model's to draw, then
    // funnel's on the last answer (salvageFloorPlan) — wire only joins what is cut off, so it never opens a second.
    return gaps([...found, ...wayInGaps(rooms), ...hubGaps(rooms)]) ?? unhub(funnel(wire(rooms)));
  };
}

/** The last answer kept when only its way in was wrong: the engine funnels it through one guardian. */
const salvageFloorPlan = (c: StageContext) => (raw: unknown): PlanRoom[] | null => {
  const { rooms, found } = readFloorPlan(c, raw);
  return found.length ? null : unhub(funnel(wire(rooms)));
};

const floorOf = (r: PlanRoom) => r.floor ?? 0;

/**
 * The plan made walkable: stairwells paired across floors (a loose one with another loose one, else made a plain room),
 * every cut-off room joined to the nearest reachable room on its floor, and a floor nothing reaches given a stair pair
 * of its own down to the nearest floor that is reached. Rooms keep the model's names; added stairs are named for where
 * they lead.
 */
export function wire(rooms: PlanRoom[]): PlanRoom[] {
  const byName = new Map(rooms.map(r => [r.name, r]));
  // A room whose stairsTo names a room on another floor is a stairwell, whether or not it said so (20b left the flag
  // off both of a Castle Black pair, and the layout then cut the crypt floor away); stairsTo anywhere else is dropped.
  for (const r of rooms) {
    const other = r.stairsTo ? byName.get(r.stairsTo) : undefined;
    if (other && floorOf(other) !== floorOf(r)) r.isStairwell = true;
    else if (!r.isStairwell) delete r.stairsTo;
  }
  const paired = (r: PlanRoom) => { const p = r.stairsTo ? byName.get(r.stairsTo) : undefined; return !!p?.isStairwell && p.stairsTo === r.name && floorOf(p) !== floorOf(r); };
  for (const r of rooms.filter(x => x.isStairwell && !paired(x))) {
    const p = r.stairsTo ? byName.get(r.stairsTo) : undefined;
    if (p?.isStairwell && floorOf(p) !== floorOf(r) && !paired(p)) { p.stairsTo = r.name; continue; }
    const other = rooms.filter(x => x !== r && x.isStairwell && !paired(x) && floorOf(x) !== floorOf(r)).sort((a, b) => Math.abs(floorOf(a) - floorOf(r)) - Math.abs(floorOf(b) - floorOf(r)))[0];
    if (other) { r.stairsTo = other.name; other.stairsTo = r.name; }
  }
  for (const r of rooms.filter(x => x.isStairwell && !paired(x))) { delete r.isStairwell; delete r.stairsTo; }
  const join = (a: PlanRoom, b: PlanRoom) => { a.connectsTo.push(b.name); b.connectsTo.push(a.name); };
  for (let guard = 0; guard < rooms.length; guard++) {
    const reached = reachable(rooms);
    const cut = rooms.filter(r => !reached.has(r.name));
    if (!cut.length) break;
    const lost = cut[0]!;
    const sameFloor = rooms.filter(r => reached.has(r.name) && floorOf(r) === floorOf(lost) && !r.isStairwell);
    if (sameFloor.length) { join(lost, sameFloor.find(r => r.isHallway) ?? sameFloor[0]!); continue; }
    const target = rooms.filter(r => reached.has(r.name) && !r.isStairwell).sort((a, b) => Math.abs(floorOf(a) - floorOf(lost)) - Math.abs(floorOf(b) - floorOf(lost)))[0];
    if (!target) break;
    const unique = (n: string) => { let x = n; for (let k = 2; byName.has(x); k++) x = `${n} ${k}`; return x; };
    const up: PlanRoom = { name: unique(`Stairs to ${target.name}`), size: 'small', purpose: `A stair joining this floor to ${target.name}.`, signature: `steps worn into a hollow, leading toward ${target.name}`, phase: 'between', connectsTo: [], isStairwell: true, ...(lost.floor ? { floor: lost.floor } : {}) };
    const down: PlanRoom = { name: unique(`Stairs to ${lost.name}`), size: 'small', purpose: `A stair joining this floor to ${lost.name}.`, signature: `a stairhead opening toward ${lost.name}`, phase: 'between', connectsTo: [], isStairwell: true, ...(target.floor ? { floor: target.floor } : {}) };
    up.stairsTo = down.name; down.stairsTo = up.name;
    join(up, lost); join(down, target);
    rooms.push(up, down); byName.set(up.name, up); byName.set(down.name, down);
  }
  return rooms;
}

export const writeFloorPlan = (c: StageContext, s: Skeleton, phases: PhaseDesign[], a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress) => {
  progress('Drawing the floor plan…');
  return focused('manifest floor plan', a, onToken, floorPlanPrompt(c, s, phases), checkFloorPlan(c), 3, salvageFloorPlan(c));
};

